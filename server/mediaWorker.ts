import {execFile} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {promisify} from 'node:util';
import sharp, {type Sharp} from 'sharp';
import {db, STORAGE_DIRS} from './db.ts';
import {logger} from './logger.ts';
import {detectImageMagicBytes} from './security.ts';

const execFileAsync = promisify(execFile);

// ---------------------------------------------------------------------------
// Pluggable Malware / Virus Scanner Interface (ClamAV ready)
// ---------------------------------------------------------------------------
export interface VirusScanner {
  scanBuffer(buf: Buffer): Promise<{clean: boolean; reason?: string}>;
}

const EICAR_SIGNATURE = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

export const defaultVirusScanner: VirusScanner = {
  async scanBuffer(buf: Buffer) {
    // Reject EICAR test virus or embedded executable headers (PE/MZ, ELF, shebang)
    const headAscii = buf.subarray(0, 128).toString('utf8');
    if (headAscii.includes(EICAR_SIGNATURE) || buf.toString('utf8').includes(EICAR_SIGNATURE)) {
      return {clean: false, reason: 'Malware test signature detected'};
    }
    if ((buf[0] === 0x4d && buf[1] === 0x5a) || (buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46)) {
      return {clean: false, reason: 'Executable binary payload rejected'};
    }
    if (headAscii.startsWith('#!') || headAscii.toLowerCase().includes('<script')) {
      return {clean: false, reason: 'Active script payload rejected'};
    }
    return {clean: true};
  },
};

// ---------------------------------------------------------------------------
// Pluggable Number-Plate Blur Provider Interface
// ---------------------------------------------------------------------------
export interface NumberPlateBlurProvider {
  applyBlur(
    image: Sharp,
    meta: {width: number; height: number; category: string}
  ): Promise<{pipeline: Sharp; blurred: boolean}>;
}

export const defaultPlateBlurProvider: NumberPlateBlurProvider = {
  async applyBlur(image, meta) {
    // In front/rear shots on Indian motorcycles & scooters, number plates sit in the lower-center band.
    // Production deployments can swap in an ONNX/OpenCV detector behind this interface.
    if (!['front', 'rear'].includes(meta.category) || meta.width < 200 || meta.height < 200) {
      return {pipeline: image, blurred: false};
    }
    const regionW = Math.round(meta.width * 0.24);
    const regionH = Math.round(meta.height * 0.1);
    const left = Math.round((meta.width - regionW) / 2);
    const top = Math.round(meta.height * (meta.category === 'rear' ? 0.68 : 0.56));
    const baseBuf = await image.toBuffer();
    const blurredPatch = await sharp(baseBuf)
      .extract({left, top, width: regionW, height: regionH})
      .blur(18)
      .toBuffer();
    return {
      pipeline: sharp(baseBuf).composite([{input: blurredPatch, left, top}]),
      blurred: true,
    };
  },
};

// ---------------------------------------------------------------------------
// Image Processing Pipeline (magic-byte check, strip EXIF GPS, auto-rotate,
// 400px/1200px/2400px WebP renditions)
// ---------------------------------------------------------------------------
export async function processAndStoreVehicleImage(opts: {
  vehicleId: string;
  buffer: Buffer;
  category: string;
  angleDeg?: number | null;
  sortOrder: number;
  isCover?: boolean;
  blurPlate?: boolean;
}): Promise<{
  id: string;
  thumbUrl: string;
  mediumUrl: string;
  largeUrl: string;
  width: number;
  height: number;
  plateBlurred: boolean;
}> {
  if (opts.buffer.length > 15 * 1024 * 1024) {
    throw new Error('File exceeds 15 MB limit');
  }
  const detected = detectImageMagicBytes(opts.buffer);
  if (!detected) {
    throw new Error('Unsupported or invalid image file (magic-byte check failed)');
  }
  const scan = await defaultVirusScanner.scanBuffer(opts.buffer);
  if (!scan.clean) {
    throw new Error(scan.reason || 'Security scan failed');
  }

  const imageId = crypto.randomUUID();
  const origDir = path.join(STORAGE_DIRS.originals, opts.vehicleId);
  const mediaDir = path.join(STORAGE_DIRS.media, opts.vehicleId);
  fs.mkdirSync(origDir, {recursive: true});
  fs.mkdirSync(mediaDir, {recursive: true});

  const origPath = path.join(origDir, `${imageId}.${detected}`);
  fs.writeFileSync(origPath, opts.buffer);

  // Auto-rotate and strip all EXIF/GPS metadata (sharp strips metadata by default)
  let working = sharp(opts.buffer).rotate();
  const metadata = await working.metadata();
  const width = metadata.width || 1200;
  const height = metadata.height || 900;

  let plateBlurred = false;
  if (opts.blurPlate) {
    const res = await defaultPlateBlurProvider.applyBlur(working, {
      width,
      height,
      category: opts.category,
    });
    working = res.pipeline;
    plateBlurred = res.blurred;
  }

  const normalizedBuf = await working.toBuffer();

  const thumbPath = path.join(mediaDir, `${imageId}_thumb.webp`);
  const medPath = path.join(mediaDir, `${imageId}_medium.webp`);
  const largePath = path.join(mediaDir, `${imageId}_large.webp`);

  await Promise.all([
    sharp(normalizedBuf).resize({width: 400, withoutEnlargement: true}).webp({quality: 80}).toFile(thumbPath),
    sharp(normalizedBuf).resize({width: 1200, withoutEnlargement: true}).webp({quality: 82}).toFile(medPath),
    sharp(normalizedBuf).resize({width: 2400, withoutEnlargement: true}).webp({quality: 85}).toFile(largePath),
  ]);

  const thumbUrl = `/media/${opts.vehicleId}/${imageId}_thumb.webp`;
  const mediumUrl = `/media/${opts.vehicleId}/${imageId}_medium.webp`;
  const largeUrl = `/media/${opts.vehicleId}/${imageId}_large.webp`;

  db.prepare(
    `INSERT INTO vehicle_images (
      id, vehicle_id, original_path, thumb_url, medium_url, large_url,
      category, angle_deg, sort_order, is_cover, plate_blurred, width, height, size_bytes, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    imageId,
    opts.vehicleId,
    origPath,
    thumbUrl,
    mediumUrl,
    largeUrl,
    opts.category,
    opts.angleDeg ?? null,
    opts.sortOrder,
    opts.isCover ? 1 : 0,
    plateBlurred ? 1 : 0,
    width,
    height,
    opts.buffer.length,
    new Date().toISOString()
  );

  if (opts.isCover) {
    db.prepare(`UPDATE vehicles SET cover_image_url = ?, updated_at = ? WHERE id = ?`).run(
      mediumUrl,
      new Date().toISOString(),
      opts.vehicleId
    );
  }

  syncSpin360FromImages(opts.vehicleId);

  return {id: imageId, thumbUrl, mediumUrl, largeUrl, width, height, plateBlurred};
}

export function syncSpin360FromImages(vehicleId: string): void {
  const rows = db
    .prepare(
      `SELECT id, thumb_url, medium_url, angle_deg, category, sort_order
       FROM vehicle_images
       WHERE vehicle_id = ?
       ORDER BY COALESCE(angle_deg, sort_order * 15) ASC, sort_order ASC`
    )
    .all(vehicleId) as Array<{
    id: string;
    thumb_url: string;
    medium_url: string;
    angle_deg: number | null;
    category: string;
    sort_order: number;
  }>;

  const angleTagged = rows.filter((r) => r.angle_deg !== null);
  const existing = db.prepare(`SELECT hotspots_json FROM spin_360 WHERE vehicle_id = ?`).get(vehicleId) as
    | {hotspots_json: string}
    | undefined;
  const hotspotsJson = existing?.hotspots_json || '[]';

  if (angleTagged.length >= 24) {
    const angles = angleTagged.map((r) => r.angle_deg || 0).sort((a, b) => a - b);
    let maxGap = 0;
    for (let i = 1; i < angles.length; i++) {
      maxGap = Math.max(maxGap, angles[i] - angles[i - 1]);
    }
    const wrapGap = 360 - angles[angles.length - 1] + angles[0];
    maxGap = Math.max(maxGap, wrapGap);
    const gapsWarning =
      maxGap > 24 ? `Detected ${maxGap}° angular gap between walk-around frames. Consider filling missing angles.` : '';
    const coverageScore = Math.min(100, Math.round((angleTagged.length / 36) * 100));

    db.prepare(
      `INSERT INTO spin_360 (vehicle_id, mode, frame_urls_json, thumb_urls_json, hotspots_json, coverage_score, gaps_warning, updated_at)
       VALUES (?, 'SPIN_360', ?, ?, ?, ?, ?, ?)
       ON CONFLICT(vehicle_id) DO UPDATE SET
         mode = 'SPIN_360',
         frame_urls_json = excluded.frame_urls_json,
         thumb_urls_json = excluded.thumb_urls_json,
         coverage_score = excluded.coverage_score,
         gaps_warning = excluded.gaps_warning,
         updated_at = excluded.updated_at`
    ).run(
      vehicleId,
      JSON.stringify(angleTagged.map((r) => r.medium_url)),
      JSON.stringify(angleTagged.map((r) => r.thumb_url)),
      hotspotsJson,
      coverageScore,
      gapsWarning,
      new Date().toISOString()
    );
  } else {
    const frames = rows.map((r) => r.medium_url);
    const thumbs = rows.map((r) => r.thumb_url);
    const warning =
      rows.length > 0
        ? `Only ${angleTagged.length} angle-tagged frames uploaded (minimum 24 required for 360° spin). Displaying guided Photo Tour.`
        : '';
    db.prepare(
      `INSERT INTO spin_360 (vehicle_id, mode, frame_urls_json, thumb_urls_json, hotspots_json, coverage_score, gaps_warning, updated_at)
       VALUES (?, 'PHOTO_TOUR', ?, ?, ?, ?, ?, ?)
       ON CONFLICT(vehicle_id) DO UPDATE SET
         mode = 'PHOTO_TOUR',
         frame_urls_json = excluded.frame_urls_json,
         thumb_urls_json = excluded.thumb_urls_json,
         coverage_score = excluded.coverage_score,
         gaps_warning = excluded.gaps_warning,
         updated_at = excluded.updated_at`
    ).run(
      vehicleId,
      JSON.stringify(frames),
      JSON.stringify(thumbs),
      hotspotsJson,
      Math.round((angleTagged.length / 24) * 100),
      warning,
      new Date().toISOString()
    );
  }
}

// ---------------------------------------------------------------------------
// Video Template System & Pluggable VideoProvider Interface
// ---------------------------------------------------------------------------
export type VideoTemplateStyle = 'Clean' | 'Bold' | 'Cinematic';

export interface VideoTemplateConfig {
  style: VideoTemplateStyle;
  accentHex: string;
  bgHex: string;
  textHex: string;
  badgeText: string;
  zoomRate: number;
  fadeDurationSec: number;
}

export const VIDEO_TEMPLATES: Record<VideoTemplateStyle, VideoTemplateConfig> = {
  Clean: {
    style: 'Clean',
    accentHex: '#C84B16',
    bgHex: '#FAFAF8',
    textHex: '#111317',
    badgeText: 'CERTIFIED PRE-OWNED',
    zoomRate: 0.0012,
    fadeDurationSec: 0.4,
  },
  Bold: {
    style: 'Bold',
    accentHex: '#E65C23',
    bgHex: '#111317',
    textHex: '#FAFAF8',
    badgeText: 'READY TO RIDE',
    zoomRate: 0.002,
    fadeDurationSec: 0.3,
  },
  Cinematic: {
    style: 'Cinematic',
    accentHex: '#D97706',
    bgHex: '#0B0D10',
    textHex: '#F3F4F6',
    badgeText: 'SIGNATURE COLLECTION',
    zoomRate: 0.0015,
    fadeDurationSec: 0.6,
  },
};

export interface VideoGenerationInput {
  jobId: string;
  vehicleId: string;
  businessName: string;
  businessPhone: string;
  title: string;
  subtitle: string;
  priceFormatted: string;
  kmFormatted: string;
  ownersLabel: string;
  locationCity: string;
  imagePaths: string[];
  templateStyle: VideoTemplateStyle;
  voiceoverEnabled: boolean;
  onProgress: (pct: number) => void;
}

export interface VideoGenerationOutput {
  verticalMp4Url: string;
  horizontalMp4Url: string;
  posterUrl: string;
  hlsManifestUrl: string;
  transcript: string;
  durationSec: number;
}

export interface VideoProvider {
  generatePromoVideo(input: VideoGenerationInput): Promise<VideoGenerationOutput>;
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatInrShort(n: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(n);
}

async function renderOverlayPng(
  width: number,
  height: number,
  svgContent: string,
  outPath: string
): Promise<void> {
  await sharp(Buffer.from(svgContent)).resize(width, height).png().toFile(outPath);
}

export class FFmpegVideoProvider implements VideoProvider {
  async generatePromoVideo(input: VideoGenerationInput): Promise<VideoGenerationOutput> {
    const tmpl = VIDEO_TEMPLATES[input.templateStyle] || VIDEO_TEMPLATES.Clean;
    const tmpDir = path.join(STORAGE_DIRS.tmp, input.jobId);
    const outDir = path.join(STORAGE_DIRS.videos, input.vehicleId);
    fs.mkdirSync(tmpDir, {recursive: true});
    fs.mkdirSync(outDir, {recursive: true});

    try {
      input.onProgress(12);

      // Prepare up to 5 slide frames (or repeat available frames so video is always 20-24s)
      const sourceImages = input.imagePaths.filter((p) => fs.existsSync(p));
      if (sourceImages.length === 0) {
        throw new Error('No source images available for video generation');
      }
      const slides: string[] = [];
      for (let i = 0; i < 5; i++) {
        slides.push(sourceImages[i % sourceImages.length]);
      }

      // Render intro & outro cards + lower-third overlays for 16:9 and 9:16
      const hIntroPath = path.join(tmpDir, 'h_intro.png');
      const hOutroPath = path.join(tmpDir, 'h_outro.png');
      const hLowerPath = path.join(tmpDir, 'h_lower.png');
      const vIntroPath = path.join(tmpDir, 'v_intro.png');
      const vOutroPath = path.join(tmpDir, 'v_outro.png');
      const vLowerPath = path.join(tmpDir, 'v_lower.png');

      await Promise.all([
        renderOverlayPng(
          1280,
          720,
          `<svg width="1280" height="720" xmlns="http://www.w3.org/2000/svg">
            <rect width="1280" height="720" fill="${tmpl.bgHex}"/>
            <rect x="80" y="210" width="96" height="8" fill="${tmpl.accentHex}"/>
            <text x="80" y="270" font-family="sans-serif" font-size="24" font-weight="600" fill="${tmpl.accentHex}">${escapeXml(tmpl.badgeText)}</text>
            <text x="80" y="350" font-family="sans-serif" font-size="58" font-weight="700" fill="${tmpl.textHex}">${escapeXml(input.title)}</text>
            <text x="80" y="410" font-family="sans-serif" font-size="30" fill="${tmpl.textHex}" opacity="0.78">${escapeXml(input.subtitle)}</text>
            <text x="80" y="510" font-family="sans-serif" font-size="44" font-weight="700" fill="${tmpl.accentHex}">${escapeXml(input.priceFormatted)}</text>
            <text x="80" y="640" font-family="sans-serif" font-size="22" fill="${tmpl.textHex}" opacity="0.65">${escapeXml(input.businessName)} · ${escapeXml(input.locationCity)}</text>
          </svg>`,
          hIntroPath
        ),
        renderOverlayPng(
          1280,
          720,
          `<svg width="1280" height="720" xmlns="http://www.w3.org/2000/svg">
            <rect width="1280" height="720" fill="${tmpl.bgHex}"/>
            <text x="640" y="290" text-anchor="middle" font-family="sans-serif" font-size="52" font-weight="700" fill="${tmpl.textHex}">${escapeXml(input.businessName)}</text>
            <text x="640" y="360" text-anchor="middle" font-family="sans-serif" font-size="30" fill="${tmpl.textHex}" opacity="0.8">Book a Test Ride Today</text>
            <rect x="440" y="410" width="400" height="68" rx="10" fill="${tmpl.accentHex}"/>
            <text x="640" y="454" text-anchor="middle" font-family="sans-serif" font-size="28" font-weight="700" fill="#FFFFFF">${escapeXml(input.businessPhone)}</text>
          </svg>`,
          hOutroPath
        ),
        renderOverlayPng(
          1280,
          720,
          `<svg width="1280" height="720" xmlns="http://www.w3.org/2000/svg">
            <rect x="48" y="556" width="1184" height="116" rx="12" fill="#0B0D10" fill-opacity="0.82"/>
            <rect x="48" y="556" width="8" height="116" fill="${tmpl.accentHex}"/>
            <text x="84" y="606" font-family="sans-serif" font-size="30" font-weight="700" fill="#FFFFFF">${escapeXml(input.title)}</text>
            <text x="84" y="644" font-family="sans-serif" font-size="22" fill="#D1D5DB">${escapeXml(input.kmFormatted)} · ${escapeXml(input.ownersLabel)} · ${escapeXml(input.locationCity)}</text>
            <text x="1196" y="626" text-anchor="end" font-family="sans-serif" font-size="34" font-weight="700" fill="${tmpl.accentHex}">${escapeXml(input.priceFormatted)}</text>
          </svg>`,
          hLowerPath
        ),
        renderOverlayPng(
          720,
          1280,
          `<svg width="720" height="1280" xmlns="http://www.w3.org/2000/svg">
            <rect width="720" height="1280" fill="${tmpl.bgHex}"/>
            <rect x="64" y="420" width="80" height="8" fill="${tmpl.accentHex}"/>
            <text x="64" y="476" font-family="sans-serif" font-size="22" font-weight="600" fill="${tmpl.accentHex}">${escapeXml(tmpl.badgeText)}</text>
            <text x="64" y="548" font-family="sans-serif" font-size="46" font-weight="700" fill="${tmpl.textHex}">${escapeXml(input.title)}</text>
            <text x="64" y="604" font-family="sans-serif" font-size="26" fill="${tmpl.textHex}" opacity="0.78">${escapeXml(input.subtitle)}</text>
            <text x="64" y="700" font-family="sans-serif" font-size="44" font-weight="700" fill="${tmpl.accentHex}">${escapeXml(input.priceFormatted)}</text>
            <text x="64" y="1160" font-family="sans-serif" font-size="22" fill="${tmpl.textHex}" opacity="0.65">${escapeXml(input.businessName)}</text>
          </svg>`,
          vIntroPath
        ),
        renderOverlayPng(
          720,
          1280,
          `<svg width="720" height="1280" xmlns="http://www.w3.org/2000/svg">
            <rect width="720" height="1280" fill="${tmpl.bgHex}"/>
            <text x="360" y="540" text-anchor="middle" font-family="sans-serif" font-size="44" font-weight="700" fill="${tmpl.textHex}">${escapeXml(input.businessName)}</text>
            <text x="360" y="600" text-anchor="middle" font-family="sans-serif" font-size="26" fill="${tmpl.textHex}" opacity="0.8">Inspected · RC Verified</text>
            <rect x="140" y="650" width="440" height="68" rx="10" fill="${tmpl.accentHex}"/>
            <text x="360" y="694" text-anchor="middle" font-family="sans-serif" font-size="26" font-weight="700" fill="#FFFFFF">${escapeXml(input.businessPhone)}</text>
          </svg>`,
          vOutroPath
        ),
        renderOverlayPng(
          720,
          1280,
          `<svg width="720" height="1280" xmlns="http://www.w3.org/2000/svg">
            <rect x="32" y="1020" width="656" height="160" rx="14" fill="#0B0D10" fill-opacity="0.84"/>
            <text x="60" y="1074" font-family="sans-serif" font-size="28" font-weight="700" fill="#FFFFFF">${escapeXml(input.title)}</text>
            <text x="60" y="1114" font-family="sans-serif" font-size="20" fill="#D1D5DB">${escapeXml(input.kmFormatted)} · ${escapeXml(input.ownersLabel)}</text>
            <text x="60" y="1156" font-family="sans-serif" font-size="30" font-weight="700" fill="${tmpl.accentHex}">${escapeXml(input.priceFormatted)}</text>
          </svg>`,
          vLowerPath
        ),
      ]);

      // Normalize 5 slides for Horizontal (1280x720) & Vertical (720x1280)
      const hSlidePaths: string[] = [];
      const vSlidePaths: string[] = [];
      for (let i = 0; i < slides.length; i++) {
        const hs = path.join(tmpDir, `hs_${i}.jpg`);
        const vs = path.join(tmpDir, `vs_${i}.jpg`);
        await sharp(slides[i])
          .resize(1280, 720, {fit: 'cover', position: 'center'})
          .jpeg({quality: 90})
          .toFile(hs);
        await sharp(slides[i])
          .resize(720, 1280, {fit: 'cover', position: 'center'})
          .jpeg({quality: 90})
          .toFile(vs);
        hSlidePaths.push(hs);
        vSlidePaths.push(vs);
      }

      // Poster image
      const posterPath = path.join(outDir, `${input.jobId}_poster.jpg`);
      await sharp(hSlidePaths[0]).jpeg({quality: 86}).toFile(posterPath);

      input.onProgress(35);

      // Generate warm royalty-free ambient chime AAC audio (24 seconds) using FFmpeg
      const audioPath = path.join(tmpDir, 'ambient.aac');
      try {
        await execFileAsync(
          'ffmpeg',
          [
            '-y',
            '-f',
            'lavfi',
            '-i',
            "aevalsrc='0.06*sin(2*PI*220*t)*exp(-0.12*(t-4*floor(t/4)))+0.04*sin(2*PI*330*t)*exp(-0.18*(t-4*floor(t/4)))':s=44100:d=24",
            '-c:a',
            'aac',
            '-b:a',
            '96k',
            audioPath,
          ],
          {timeout: 30000}
        );
      } catch {
        await execFileAsync(
          'ffmpeg',
          [
            '-y',
            '-f',
            'lavfi',
            '-i',
            'anullsrc=r=44100:cl=stereo',
            '-t',
            '24',
            '-c:a',
            'aac',
            '-b:a',
            '64k',
            audioPath,
          ],
          {timeout: 20000}
        );
      }

      input.onProgress(52);

      // Render Horizontal MP4 (3s intro + 5*3.4s Ken Burns slides + 4s outro = 24s)
      const hOutPath = path.join(outDir, `${input.jobId}_horizontal.mp4`);
      const hInputs = [
        '-loop', '1', '-t', '3', '-i', hIntroPath,
        ...hSlidePaths.flatMap((p) => ['-loop', '1', '-t', '3.4', '-i', p]),
        '-loop', '1', '-t', '4', '-i', hOutroPath,
        '-i', hLowerPath,
        '-i', audioPath,
      ];
      const hFilter = [
        '[0:v]scale=1280:720,setsar=1[v0]',
        '[1:v]scale=1360:765,crop=1280:720:x=\'t*12\':y=22,setsar=1[v1]',
        '[2:v]scale=1360:765,crop=1280:720:x=\'80-t*12\':y=22,setsar=1[v2]',
        '[3:v]scale=1360:765,crop=1280:720:x=40:y=\'t*8\',setsar=1[v3]',
        '[4:v]scale=1360:765,crop=1280:720:x=\'t*10\':y=22,setsar=1[v4]',
        '[5:v]scale=1360:765,crop=1280:720:x=\'80-t*10\':y=22,setsar=1[v5]',
        '[6:v]scale=1280:720,setsar=1[v6]',
        '[v1][v2][v3][v4][v5]concat=n=5:v=1:a=0[mid]',
        '[mid][7:v]overlay=0:0[mid_lt]',
        '[v0][mid_lt][v6]concat=n=3:v=1:a=0,format=yuv420p[vout]',
      ].join(';');

      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          ...hInputs,
          '-filter_complex',
          hFilter,
          '-map',
          '[vout]',
          '-map',
          '8:a',
          '-c:v',
          'libx264',
          '-threads',
          '1',
          '-preset',
          'ultrafast',
          '-crf',
          '24',
          '-r',
          '24',
          '-movflags',
          '+faststart',
          '-shortest',
          hOutPath,
        ],
        {timeout: 90000}
      );

      input.onProgress(76);

      // Render Vertical MP4 (720x1280) for Reels/Shorts/WhatsApp Status
      const vOutPath = path.join(outDir, `${input.jobId}_vertical.mp4`);
      const vInputs = [
        '-loop', '1', '-t', '3', '-i', vIntroPath,
        ...vSlidePaths.flatMap((p) => ['-loop', '1', '-t', '3.4', '-i', p]),
        '-loop', '1', '-t', '4', '-i', vOutroPath,
        '-i', vLowerPath,
        '-i', audioPath,
      ];
      const vFilter = [
        '[0:v]scale=720:1280,setsar=1[v0]',
        '[1:v]scale=780:1386,crop=720:1280:x=\'t*10\':y=50,setsar=1[v1]',
        '[2:v]scale=780:1386,crop=720:1280:x=\'60-t*10\':y=50,setsar=1[v2]',
        '[3:v]scale=780:1386,crop=720:1280:x=30:y=\'t*12\',setsar=1[v3]',
        '[4:v]scale=780:1386,crop=720:1280:x=\'t*10\':y=50,setsar=1[v4]',
        '[5:v]scale=780:1386,crop=720:1280:x=\'60-t*10\':y=50,setsar=1[v5]',
        '[6:v]scale=720:1280,setsar=1[v6]',
        '[v1][v2][v3][v4][v5]concat=n=5:v=1:a=0[mid]',
        '[mid][7:v]overlay=0:0[mid_lt]',
        '[v0][mid_lt][v6]concat=n=3:v=1:a=0,format=yuv420p[vout]',
      ].join(';');

      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          ...vInputs,
          '-filter_complex',
          vFilter,
          '-map',
          '[vout]',
          '-map',
          '8:a',
          '-c:v',
          'libx264',
          '-threads',
          '1',
          '-preset',
          'ultrafast',
          '-crf',
          '24',
          '-r',
          '24',
          '-movflags',
          '+faststart',
          '-shortest',
          vOutPath,
        ],
        {timeout: 90000}
      );

      input.onProgress(92);

      // Generate HLS stream from horizontal MP4
      const hlsDir = path.join(outDir, `${input.jobId}_hls`);
      fs.mkdirSync(hlsDir, {recursive: true});
      const hlsManifest = path.join(hlsDir, 'master.m3u8');
      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          '-i',
          hOutPath,
          '-c',
          'copy',
          '-start_number',
          '0',
          '-hls_time',
          '4',
          '-hls_list_size',
          '0',
          '-f',
          'hls',
          hlsManifest,
        ],
        {timeout: 30000}
      );

      input.onProgress(100);

      const transcript = `${input.businessName} presents this ${input.title} (${input.subtitle}) located in ${input.locationCity}. Driven ${input.kmFormatted}, ${input.ownersLabel}, priced at ${input.priceFormatted}. Inspected and RC verified. Call ${input.businessPhone} to book a test ride.`;

      return {
        verticalMp4Url: `/videos/${input.vehicleId}/${input.jobId}_vertical.mp4`,
        horizontalMp4Url: `/videos/${input.vehicleId}/${input.jobId}_horizontal.mp4`,
        posterUrl: `/videos/${input.vehicleId}/${input.jobId}_poster.jpg`,
        hlsManifestUrl: `/videos/${input.vehicleId}/${input.jobId}_hls/master.m3u8`,
        transcript,
        durationSec: 24,
      };
    } finally {
      fs.rmSync(tmpDir, {recursive: true, force: true});
    }
  }
}

const activeVideoProvider: VideoProvider = new FFmpegVideoProvider();
const inFlightJobs = new Set<string>();

// FFmpeg renders 720p x264 from several source images. On small containers
// (Render free = 512 MB) that can trigger the OOM killer and take the whole
// service down, so refuse the job instead of crashing.
const MIN_VIDEO_MEMORY_MB = Number(process.env.MIN_VIDEO_MEMORY_MB || 700);

function constrainedMemoryMb(): number | null {
  try {
    const constrained = process.constrainedMemory?.();
    if (typeof constrained === 'number' && constrained > 0) {
      return Math.round(constrained / (1024 * 1024));
    }
  } catch {
    // ignore
  }
  return null;
}

// Run one encode at a time: concurrent FFmpeg jobs multiply memory use.
const videoQueue: string[] = [];
let videoQueueRunning = false;

async function drainVideoQueue(): Promise<void> {
  if (videoQueueRunning) return;
  videoQueueRunning = true;
  try {
    while (videoQueue.length > 0) {
      const next = videoQueue.shift()!;
      await runVideoJobWithRetry(next);
    }
  } finally {
    videoQueueRunning = false;
  }
}

function scheduleVideoJob(jobId: string): void {
  if (!videoQueue.includes(jobId)) videoQueue.push(jobId);
  void drainVideoQueue();
}

// A failed video render must not leave a listing stuck in "Processing" (hidden
// from buyers). The dealer asked to publish it, so go live without the video.
function unstickVehicleAfterVideoFailure(vehicleId: string): void {
  try {
    db.prepare(`UPDATE vehicles SET status = 'Live', updated_at = ? WHERE id = ? AND status = 'Processing'`).run(
      new Date().toISOString(),
      vehicleId
    );
  } catch {
    // non-fatal
  }
}

export async function enqueueVideoGeneration(opts: {
  vehicleId: string;
  templateStyle: VideoTemplateStyle;
  musicTrackId?: string | null;
  voiceoverEnabled?: boolean;
}): Promise<string> {
  // Idempotency: if a Queued or Processing job already exists for same vehicle + style, return it
  const existing = db
    .prepare(
      `SELECT id FROM video_jobs
       WHERE vehicle_id = ? AND template_style = ? AND status IN ('Queued', 'Processing')
       LIMIT 1`
    )
    .get(opts.vehicleId, opts.templateStyle) as {id: string} | undefined;
  if (existing) return existing.id;

  const jobId = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO video_jobs (id, vehicle_id, template_style, music_track_id, voiceover_enabled, status, progress, attempts, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'Queued', 0, 0, ?, ?)`
  ).run(
    jobId,
    opts.vehicleId,
    opts.templateStyle,
    opts.musicTrackId || null,
    opts.voiceoverEnabled ? 1 : 0,
    now,
    now
  );

  // Run async in background worker loop with retries & backoff
  setTimeout(() => {
    scheduleVideoJob(jobId);
  }, 50);

  return jobId;
}

export async function runVideoJobWithRetry(jobId: string): Promise<void> {
  if (inFlightJobs.has(jobId)) return;
  inFlightJobs.add(jobId);

  try {
    const job = db.prepare(`SELECT * FROM video_jobs WHERE id = ?`).get(jobId) as
      | {
          id: string;
          vehicle_id: string;
          template_style: VideoTemplateStyle;
          voiceover_enabled: number;
          attempts: number;
        }
      | undefined;
    if (!job) return;

    const memoryMb = constrainedMemoryMb();
    if (memoryMb !== null && memoryMb < MIN_VIDEO_MEMORY_MB) {
      const message =
        `Video rendering needs more than the ${memoryMb} MB available on this instance. ` +
        `Run the service on a larger plan (or set SEED_VIDEO/trigger it elsewhere) to generate promo videos.`;
      logger.warn({jobId, memoryMb, min: MIN_VIDEO_MEMORY_MB}, 'Skipping video job: insufficient memory');
      db.prepare(`UPDATE video_jobs SET status = 'Failed', error_message = ?, updated_at = ? WHERE id = ?`).run(
        message,
        new Date().toISOString(),
        jobId
      );
      unstickVehicleAfterVideoFailure(job.vehicle_id);
      return;
    }

    const vehicle = db.prepare(`SELECT * FROM vehicles WHERE id = ?`).get(job.vehicle_id) as
      | {
          id: string;
          brand: string;
          model: string;
          variant: string;
          year: number;
          km_driven: number;
          owner_count: number;
          asking_price: number;
          location_city: string;
          cover_image_url: string;
        }
      | undefined;
    if (!vehicle) return;

    const settingsRow = db.prepare(`SELECT value_json FROM settings WHERE key = 'dealer_profile'`).get() as
      | {value_json: string}
      | undefined;
    const dealer = settingsRow
      ? (JSON.parse(settingsRow.value_json) as {businessName?: string; phone?: string})
      : {businessName: 'Dakshin Motors', phone: '+91 98450 24680'};

    const images = db
      .prepare(`SELECT original_path, medium_url FROM vehicle_images WHERE vehicle_id = ? ORDER BY is_cover DESC, sort_order ASC`)
      .all(vehicle.id) as Array<{original_path: string; medium_url: string}>;

    // Resolve local file paths for source images (including seeded assets in src/assets/images)
    const imagePaths: string[] = [];
    for (const img of images) {
      if (img.original_path && fs.existsSync(img.original_path)) {
        imagePaths.push(img.original_path);
      } else if (img.medium_url.startsWith('/src/assets/')) {
        const p = path.resolve(process.cwd(), img.medium_url.slice(1));
        if (fs.existsSync(p)) imagePaths.push(p);
      } else if (img.medium_url.startsWith('/media/')) {
        const p = path.resolve(STORAGE_DIRS.root, img.medium_url.slice(1));
        if (fs.existsSync(p)) imagePaths.push(p);
      }
    }
    if (imagePaths.length === 0 && vehicle.cover_image_url.startsWith('/src/assets/')) {
      const p = path.resolve(process.cwd(), vehicle.cover_image_url.slice(1));
      if (fs.existsSync(p)) imagePaths.push(p);
    }

    db.prepare(`UPDATE video_jobs SET status = 'Processing', progress = 5, attempts = attempts + 1, updated_at = ? WHERE id = ?`).run(
      new Date().toISOString(),
      jobId
    );

    const output = await activeVideoProvider.generatePromoVideo({
      jobId,
      vehicleId: vehicle.id,
      businessName: dealer.businessName || 'Dakshin Motors',
      businessPhone: dealer.phone || '+91 98450 24680',
      title: `${vehicle.year} ${vehicle.brand} ${vehicle.model}`,
      subtitle: `${vehicle.variant} · ${vehicle.location_city}`,
      priceFormatted: formatInrShort(vehicle.asking_price),
      kmFormatted: `${new Intl.NumberFormat('en-IN').format(vehicle.km_driven)} km`,
      ownersLabel: vehicle.owner_count === 1 ? '1st Owner' : `${vehicle.owner_count} Owners`,
      locationCity: vehicle.location_city,
      imagePaths,
      templateStyle: job.template_style,
      voiceoverEnabled: Boolean(job.voiceover_enabled),
      onProgress: (pct) => {
        db.prepare(`UPDATE video_jobs SET progress = ?, updated_at = ? WHERE id = ?`).run(
          pct,
          new Date().toISOString(),
          jobId
        );
      },
    });

    const assetId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO video_assets (id, vehicle_id, job_id, template_style, vertical_mp4_url, horizontal_mp4_url, poster_url, hls_manifest_url, transcript, duration_sec, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      assetId,
      vehicle.id,
      jobId,
      job.template_style,
      output.verticalMp4Url,
      output.horizontalMp4Url,
      output.posterUrl,
      output.hlsManifestUrl,
      output.transcript,
      output.durationSec,
      new Date().toISOString()
    );

    db.prepare(`UPDATE video_jobs SET status = 'Ready', progress = 100, error_message = '', updated_at = ? WHERE id = ?`).run(
      new Date().toISOString(),
      jobId
    );
    // If vehicle was Processing, move to Live automatically
    db.prepare(`UPDATE vehicles SET status = 'Live', updated_at = ? WHERE id = ? AND status = 'Processing'`).run(
      new Date().toISOString(),
      vehicle.id
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Video generation failed';
    logger.error({jobId, err: message}, 'Video job failed');
    const current = db.prepare(`SELECT attempts FROM video_jobs WHERE id = ?`).get(jobId) as {attempts: number} | undefined;
    const attempts = current?.attempts || 1;
    if (attempts < 3) {
      db.prepare(`UPDATE video_jobs SET status = 'Queued', error_message = ?, updated_at = ? WHERE id = ?`).run(
        message,
        new Date().toISOString(),
        jobId
      );
      setTimeout(() => scheduleVideoJob(jobId), attempts * 3000);
    } else {
      db.prepare(`UPDATE video_jobs SET status = 'Failed', error_message = ?, updated_at = ? WHERE id = ?`).run(
        message,
        new Date().toISOString(),
        jobId
      );
      const failedJob = db.prepare(`SELECT vehicle_id FROM video_jobs WHERE id = ?`).get(jobId) as
        | {vehicle_id: string}
        | undefined;
      if (failedJob) unstickVehicleAfterVideoFailure(failedJob.vehicle_id);
    }
  } finally {
    inFlightJobs.delete(jobId);
  }
}

// ---------------------------------------------------------------------------
// Seeded 24-frame 360° Studio Sequence Generator (real local WebP frames)
// ---------------------------------------------------------------------------
export async function generateStudio360FramesFromCover(
  vehicleId: string,
  sourceImagePath: string,
  frameCount = 24
): Promise<{frameUrls: string[]; thumbUrls: string[]}> {
  const spinDir = path.join(STORAGE_DIRS.media, vehicleId, 'spin');
  fs.mkdirSync(spinDir, {recursive: true});

  const frameUrls: string[] = [];
  const thumbUrls: string[] = [];

  if (!fs.existsSync(sourceImagePath)) {
    return {frameUrls, thumbUrls};
  }

  const baseBuf = await sharp(sourceImagePath).resize(900, 675, {fit: 'cover'}).toBuffer();

  for (let i = 0; i < frameCount; i++) {
    const angle = Math.round((i * 360) / frameCount);
    const frameFile = `frame_${String(i).padStart(2, '0')}.webp`;
    const thumbFile = `thumb_${String(i).padStart(2, '0')}.webp`;
    const framePath = path.join(spinDir, frameFile);
    const thumbPath = path.join(spinDir, thumbFile);

    if (!fs.existsSync(framePath)) {
      // Simulate subtle studio turntable perspective & angle indicator overlay per frame
      const rad = (angle * Math.PI) / 180;
      const scaleX = Math.max(0.65, Math.abs(Math.cos(rad * 0.5)) * 0.35 + 0.65);
      const flip = angle > 90 && angle < 270;
      const targetW = Math.round(820 * scaleX);
      let bikeLayer = sharp(baseBuf).resize(targetW, 560, {fit: 'contain', background: {r: 245, g: 245, b: 243, alpha: 0}});
      if (flip) bikeLayer = bikeLayer.flop();
      const bikeBuf = await bikeLayer.png().toBuffer();

      const indicatorSvg = `<svg width="900" height="675" xmlns="http://www.w3.org/2000/svg">
        <rect width="900" height="675" fill="#F3F2EE"/>
        <ellipse cx="450" cy="590" rx="340" ry="38" fill="#E2E0DA"/>
        <ellipse cx="450" cy="590" rx="340" ry="38" fill="none" stroke="#C84B16" stroke-width="2" stroke-opacity="0.45"/>
        <circle cx="${450 + Math.round(Math.sin(rad) * 300)}" cy="${590 + Math.round(Math.cos(rad) * 32)}" r="6" fill="#C84B16"/>
        <text x="450" y="646" text-anchor="middle" font-family="monospace" font-size="14" fill="#52525B">${angle}° WALK-AROUND</text>
      </svg>`;

      await sharp(Buffer.from(indicatorSvg))
        .composite([{input: bikeBuf, gravity: 'center'}])
        .webp({quality: 78})
        .toFile(framePath);

      await sharp(framePath).resize(320, 240).webp({quality: 70}).toFile(thumbPath);
    }

    frameUrls.push(`/media/${vehicleId}/spin/${frameFile}`);
    thumbUrls.push(`/media/${vehicleId}/spin/${thumbFile}`);
  }

  return {frameUrls, thumbUrls};
}
