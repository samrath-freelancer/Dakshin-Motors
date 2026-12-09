import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import {db, STORAGE_DIRS} from './db.ts';
import {logger} from './logger.ts';
import {enqueueVideoGeneration, generateStudio360FramesFromCover} from './mediaWorker.ts';
import {encryptField, hashPassword} from './security.ts';

const GENERATED_ASSETS = {
  classic350: '/src/assets/images/bike_classic_350_1796755072786.jpg',
  duke390: '/src/assets/images/bike_duke_390_1796755071485.jpg',
  ather450x: '/src/assets/images/bike_ather_450x_1796755073700.jpg',
  activa6g: '/src/assets/images/bike_activa_6g_1796755071855.jpg',
  interceptor650: '/src/assets/images/bike_interceptor_650_1796755073000.jpg',
  himalayan411: '/src/assets/images/bike_himalayan_adv_1796756958133.jpg',
  mt15: '/src/assets/images/bike_mt15_streetfighter_1796756958029.jpg',
  olaS1Pro: '/src/assets/images/bike_ola_electric_scooter_1796756958158.jpg',
  hunter350: '/src/assets/images/bike_hunter_350_1796760930179.jpg',
  speed400: '/src/assets/images/bike_triumph_speed_400_1796760928878.jpg',
  tvsIqube: '/src/assets/images/bike_tvs_iqube_ev_1796760929813.jpg',
  gixxerSf250: '/src/assets/images/bike_gixxer_sf250_1796760929383.jpg',
  showroom: '/src/assets/images/hero_dealership_showroom_1796755071159.jpg',
};

function isReadableImage(file: string): boolean {
  try {
    return fs.existsSync(file) && fs.statSync(file).isFile() && fs.statSync(file).size > 0;
  } catch {
    return false;
  }
}

async function createStudioGalleryAngles(
  vehicleId: string,
  srcFile: string
): Promise<{frontUrl: string; detailUrl: string}> {
  const outDir = path.join(STORAGE_DIRS.media, vehicleId);
  fs.mkdirSync(outDir, {recursive: true});
  const frontPath = path.join(outDir, 'gallery-front.webp');
  const detailPath = path.join(outDir, 'gallery-detail.webp');
  const frontUrl = `/media/${vehicleId}/gallery-front.webp`;
  const detailUrl = `/media/${vehicleId}/gallery-detail.webp`;

  if (!isReadableImage(srcFile)) {
    return {frontUrl: GENERATED_ASSETS.classic350, detailUrl: GENERATED_ASSETS.classic350};
  }

  const meta = await sharp(srcFile).metadata();
  const w = meta.width || 1200;
  const h = meta.height || 900;

  if (!fs.existsSync(frontPath)) {
    await sharp(srcFile)
      .extract({
        left: Math.round(w * 0.14),
        top: Math.round(h * 0.08),
        width: Math.max(300, Math.round(w * 0.72)),
        height: Math.max(240, Math.round(h * 0.78)),
      })
      .resize(1200, 900, {fit: 'cover'})
      .webp({quality: 84})
      .toFile(frontPath);
  }

  if (!fs.existsSync(detailPath)) {
    await sharp(srcFile)
      .extract({
        left: Math.round(w * 0.24),
        top: Math.round(h * 0.22),
        width: Math.max(280, Math.round(w * 0.56)),
        height: Math.max(220, Math.round(h * 0.58)),
      })
      .resize(1200, 900, {fit: 'cover'})
      .webp({quality: 84})
      .toFile(detailPath);
  }

  return {frontUrl, detailUrl};
}

async function createDerivedStudioImage(
  vehicleId: string,
  baseUrl: string,
  label: string,
  tintHex: string
): Promise<string> {
  const outDir = path.join(STORAGE_DIRS.media, vehicleId);
  fs.mkdirSync(outDir, {recursive: true});
  const outPath = path.join(outDir, 'cover.webp');
  const publicUrl = `/media/${vehicleId}/cover.webp`;

  if (fs.existsSync(outPath)) return publicUrl;

  const srcPath = path.resolve(process.cwd(), baseUrl.slice(1));
  if (isReadableImage(srcPath)) {
    const base = await sharp(srcPath).resize(1200, 900, {fit: 'cover'}).toBuffer();
    const badgeSvg = `<svg width="1200" height="900" xmlns="http://www.w3.org/2000/svg">
      <rect x="0" y="840" width="1200" height="60" fill="#111317" fill-opacity="0.72"/>
      <rect x="0" y="840" width="12" height="60" fill="${tintHex}"/>
      <text x="36" y="878" font-family="sans-serif" font-size="22" font-weight="600" fill="#FAFAF8">${label}</text>
    </svg>`;
    await sharp(base)
      .modulate({saturation: 0.9, brightness: 0.98})
      .composite([{input: Buffer.from(badgeSvg), top: 0, left: 0}])
      .webp({quality: 84})
      .toFile(outPath);
    return publicUrl;
  }
  return baseUrl;
}

async function seedDefaultAdmin(now: string): Promise<void> {
  // Seed demo Super Admin user if none exists.
  // Override the defaults on public deployments via SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD.
  const adminCount = (
    db.prepare(`SELECT COUNT(*) as c FROM users WHERE role = 'SUPER_ADMIN' AND deleted_at IS NULL`).get() as {c: number}
  ).c;
  if (adminCount > 0 || process.env.SEED_ADMIN === 'false') return;

  const adminId = 'user-admin-default';
  const adminEmail = (process.env.SEED_ADMIN_EMAIL || 'admin@dakshinmotors.in').trim().toLowerCase();
  const adminPassword = process.env.SEED_ADMIN_PASSWORD || 'DakshinAdmin2026!';
  if (!process.env.SEED_ADMIN_PASSWORD && process.env.NODE_ENV === 'production') {
    logger.warn(
      'Seeding Super Admin with the DEFAULT demo password. Set SEED_ADMIN_PASSWORD (and SEED_ADMIN_EMAIL) and rotate it after first login.'
    );
  }
  const adminPassHash = await hashPassword(adminPassword);
  db.prepare(
    `INSERT INTO users (id, email, name, phone_enc, role, password_hash, email_verified, phone_verified, mfa_enabled, created_at, updated_at)
     VALUES (?, ?, 'Showroom Admin', ?, 'SUPER_ADMIN', ?, 1, 1, 0, ?, ?)`
  ).run(adminId, adminEmail, encryptField('+91 98450 24680'), adminPassHash, now, now);
}

export async function ensureSeedData(): Promise<void> {
  const now = new Date().toISOString();

  // Settings
  const existingSettings = db.prepare(`SELECT key FROM settings WHERE key = 'dealer_profile'`).get();
  if (!existingSettings) {
    db.prepare(`INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)`).run(
      'dealer_profile',
      JSON.stringify({
        businessName: 'Dakshin Motors',
        tagline: 'Inspected Pre-Owned Motorcycles & Scooters',
        accentColor: '#C84B16',
        phone: '+91 98450 24680',
        whatsappNumber: '919845024680',
        email: 'concierge@dakshinmotors.in',
        grievanceOfficerName: 'Raghavendra Iyer',
        grievanceOfficerEmail: 'grievance@dakshinmotors.in',
        gstin: '29AABCD1234E1Z5',
        razorpayEnabled: false,
        bookingTokenInr: 2000,
      }),
      now
    );
  }

  // Branches
  const branchCount = (db.prepare(`SELECT COUNT(*) as c FROM branches`).get() as {c: number}).c;
  if (branchCount === 0) {
    const insertBranch = db.prepare(
      `INSERT INTO branches (id, name, city, state, address, phone, lat, lng, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`
    );
    insertBranch.run(
      'branch-blr',
      'Dakshin Motors Indiranagar',
      'Bengaluru',
      'Karnataka',
      '412, 100 Feet Road, Indiranagar, Bengaluru 560038',
      '+91 98450 24680',
      12.9784,
      77.6408
    );
    insertBranch.run(
      'branch-che',
      'Dakshin Motors Adyar',
      'Chennai',
      'Tamil Nadu',
      '28, Lattice Bridge Road, Adyar, Chennai 600020',
      '+91 98401 33445',
      13.0012,
      80.2565
    );
    insertBranch.run(
      'branch-pun',
      'Dakshin Motors Kothrud',
      'Pune',
      'Maharashtra',
      '104, Paud Road, Kothrud, Pune 411038',
      '+91 98220 77889',
      18.5074,
      73.8077
    );
  }

  // Music Tracks
  const trackCount = (db.prepare(`SELECT COUNT(*) as c FROM music_tracks`).get() as {c: number}).c;
  if (trackCount === 0) {
    const insertTrack = db.prepare(
      `INSERT INTO music_tracks (id, title, mood, duration_sec, file_path, is_silent, created_at) VALUES (?, ?, ?, ?, '', ?, ?)`
    );
    insertTrack.run('track-ambient', 'Studio Warm Chime (Default)', 'Clean', 24, 0, now);
    insertTrack.run('track-pulse', 'Urban Throttle Pulse', 'Bold', 24, 0, now);
    insertTrack.run('track-silent', 'Silent Safe (No Audio Track)', 'Neutral', 24, 1, now);
  }

  // Seed the admin account early so login works even if later catalogue/media
  // seeding is slow or fails on a low-memory instance.
  await seedDefaultAdmin(now);

  // Vehicles (18 realistic Indian bikes & scooters — idempotent seeding per vehicle)
  const hadVehicles = (db.prepare(`SELECT COUNT(*) as c FROM vehicles`).get() as {c: number}).c > 0;
  if (hadVehicles) {
    // Ensure new studio cover assets & derived /media files exist on disk (self-heals after container/storage resets)
    const upgradeMap: Array<{id: string; url: string}> = [
      {id: 'veh-mt15-v2', url: GENERATED_ASSETS.mt15},
      {id: 'veh-ola-s1pro', url: GENERATED_ASSETS.olaS1Pro},
      {id: 'veh-himalayan-411', url: GENERATED_ASSETS.himalayan411},
    ];
    for (const u of upgradeMap) {
      db.prepare(`UPDATE vehicles SET cover_image_url = ? WHERE id = ? AND cover_image_url LIKE '/media/%'`).run(u.url, u.id);
      db.prepare(
        `UPDATE vehicle_images SET thumb_url = ?, medium_url = ?, large_url = ? WHERE vehicle_id = ? AND is_cover = 1 AND thumb_url LIKE '/media/%/cover.webp'`
      ).run(u.url, u.url, u.url, u.id);
    }

    const existingVehicles = db
      .prepare(`SELECT id, brand, model, year, rto_code, location_city, cover_image_url FROM vehicles WHERE deleted_at IS NULL`)
      .all() as Array<{
      id: string;
      brand: string;
      model: string;
      year: number;
      rto_code: string;
      location_city: string;
      cover_image_url: string;
    }>;
    for (const v of existingVehicles) {
      if (v.cover_image_url.startsWith('/media/')) {
        const expectedDisk = path.resolve(STORAGE_DIRS.root, v.cover_image_url.slice(1));
        if (!fs.existsSync(expectedDisk)) {
          await createDerivedStudioImage(
            v.id,
            GENERATED_ASSETS.classic350,
            `${v.year} ${v.brand} ${v.model} · ${v.rto_code} ${v.location_city}`,
            '#C84B16'
          );
        }
      }
      const coverSource = v.cover_image_url.startsWith('/src/assets/')
        ? path.resolve(process.cwd(), v.cover_image_url.slice(1))
        : path.resolve(STORAGE_DIRS.root, v.cover_image_url.slice(1));
      let gallery: {frontUrl: string; detailUrl: string};
      try {
        gallery = await createStudioGalleryAngles(v.id, coverSource);
      } catch (err) {
        // A missing/corrupt cover must never abort the rest of the seed pass.
        logger.warn(
          {err: err instanceof Error ? err.message : String(err), vehicleId: v.id},
          'Skipped gallery angle generation for vehicle'
        );
        gallery = {frontUrl: GENERATED_ASSETS.classic350, detailUrl: GENERATED_ASSETS.classic350};
      }
      const {frontUrl, detailUrl} = gallery;
      db.prepare(
        `UPDATE vehicle_images SET thumb_url = ?, medium_url = ?, large_url = ? WHERE vehicle_id = ? AND sort_order = 1`
      ).run(frontUrl, frontUrl, frontUrl, v.id);
      db.prepare(
        `UPDATE vehicle_images SET thumb_url = ?, medium_url = ?, large_url = ? WHERE vehicle_id = ? AND sort_order = 2`
      ).run(detailUrl, detailUrl, detailUrl, v.id);
    }
  }

  const sampleBikes = [
    {
      id: 'veh-classic-350',
      slug: '2022-royal-enfield-classic-350-bengaluru-ka03',
      brand: 'Royal Enfield',
      model: 'Classic 350',
      variant: 'Signals Dual-Channel ABS',
      year: 2022,
      regYear: 2022,
      kmDriven: 11400,
      fuel: 'Petrol',
      engineCc: 349,
      color: 'Halcyon Green',
      ownerCount: 1,
      regState: 'Karnataka',
      rtoCode: 'KA-03',
      insuranceType: 'Comprehensive Zero-Dep',
      insuranceValid: '2027-08-15',
      serviceHistory: 'Full Authorized RE Service Log (3 services)',
      conditionGrade: 'A',
      askingPrice: 178000,
      negotiable: 1,
      branchId: 'branch-blr',
      locationCity: 'Bengaluru',
      status: 'Live',
      description:
        'Single-owner J-series Classic 350 with genuine Royal Enfield sump guard and touring seat. Zero scratches on tank, fresh rear Pirelli tire at 10,000 km.',
      highlights: ['J-Series Refined Engine', 'Dual-Channel ABS', 'Original Paint & Two Keys', 'RC & NOC Ready'],
      cover: GENERATED_ASSETS.classic350,
      has360: true,
      hasVideo: true,
      views: 412,
    },
    {
      id: 'veh-duke-390',
      slug: '2023-ktm-390-duke-bengaluru-ka01',
      brand: 'KTM',
      model: '390 Duke',
      variant: 'BS6 Quickshifter+ TFT',
      year: 2023,
      regYear: 2023,
      kmDriven: 6200,
      fuel: 'Petrol',
      engineCc: 373,
      color: 'Electronic Orange',
      ownerCount: 1,
      regState: 'Karnataka',
      rtoCode: 'KA-01',
      insuranceType: 'Comprehensive',
      insuranceValid: '2027-04-10',
      serviceHistory: 'Authorized KTM Mekhri Circle records',
      conditionGrade: 'A',
      askingPrice: 258000,
      negotiable: 1,
      branchId: 'branch-blr',
      locationCity: 'Bengaluru',
      status: 'Live',
      description:
        'Low-mileage 390 Duke with bi-directional Quickshifter+, Metzeler M5 rubber at 80% tread, and zero track abuse. Complete showroom invoice available.',
      highlights: ['Bi-directional Quickshifter+', 'Ride-by-Wire & Slipper Clutch', 'TFT Bluetooth Dash', 'Under Warranty'],
      cover: GENERATED_ASSETS.duke390,
      has360: true,
      hasVideo: true,
      views: 538,
    },
    {
      id: 'veh-ather-450x',
      slug: '2024-ather-450x-gen3-bengaluru-ka05',
      brand: 'Ather',
      model: '450X',
      variant: '3.7 kWh Pro Pack',
      year: 2024,
      regYear: 2024,
      kmDriven: 4100,
      fuel: 'Electric',
      engineCc: 0,
      color: 'Space Grey',
      ownerCount: 1,
      regState: 'Karnataka',
      rtoCode: 'KA-05',
      insuranceType: 'Comprehensive EV Cover',
      insuranceValid: '2028-01-20',
      serviceHistory: 'Ather Space Indiranagar verified battery health 98%',
      conditionGrade: 'A',
      askingPrice: 126000,
      negotiable: 0,
      branchId: 'branch-blr',
      locationCity: 'Bengaluru',
      status: 'Live',
      description:
        'Practically new Ather 450X 3.7 kWh with active Pro Pack, Google Maps navigation on dash, Warp mode, and original 700W Ather Duo charger included.',
      highlights: ['98% Battery SoH Certified', 'Pro Pack Active', '700W Fast Charger Included', 'Zero Emission EV'],
      cover: GENERATED_ASSETS.ather450x,
      has360: true,
      hasVideo: true,
      views: 364,
    },
    {
      id: 'veh-activa-6g',
      slug: '2022-honda-activa-6g-dlx-chennai-tn07',
      brand: 'Honda',
      model: 'Activa 6G',
      variant: 'DLX LED Alloy',
      year: 2022,
      regYear: 2022,
      kmDriven: 14800,
      fuel: 'Petrol',
      engineCc: 109,
      color: 'Pearl Precious White',
      ownerCount: 1,
      regState: 'Tamil Nadu',
      rtoCode: 'TN-07',
      insuranceType: 'Third-Party + OD',
      insuranceValid: '2027-06-30',
      serviceHistory: 'Honda Wing Adyar 4-service record',
      conditionGrade: 'A',
      askingPrice: 64500,
      negotiable: 1,
      branchId: 'branch-che',
      locationCity: 'Chennai',
      status: 'Live',
      description:
        'Silently refined eSP 110cc commuter scooter used for daily Adyar-Guindy office commute. Fresh drive belt, new battery installed last month.',
      highlights: ['Silent ACG Starter', '52 km/l Real Mileage', 'New Amaron Battery', 'Single Lady Owner'],
      cover: GENERATED_ASSETS.activa6g,
      has360: true,
      hasVideo: false,
      views: 289,
    },
    {
      id: 'veh-interceptor-650',
      slug: '2021-royal-enfield-interceptor-650-pune-mh12',
      brand: 'Royal Enfield',
      model: 'Interceptor 650',
      variant: 'Sunset Strip Twin BS6',
      year: 2021,
      regYear: 2021,
      kmDriven: 13200,
      fuel: 'Petrol',
      engineCc: 648,
      color: 'Sunset Strip Orange',
      ownerCount: 1,
      regState: 'Maharashtra',
      rtoCode: 'MH-12',
      insuranceType: 'Comprehensive',
      insuranceValid: '2027-03-18',
      serviceHistory: 'Authorized RE Pune service history',
      conditionGrade: 'A',
      askingPrice: 265000,
      negotiable: 1,
      branchId: 'branch-pun',
      locationCity: 'Pune',
      status: 'Live',
      description:
        'Immaculate 648cc parallel-twin roadster with brushed aluminum engine cases, stock twin chrome pipes, and Royal Enfield touring seat.',
      highlights: ['648cc Parallel Twin', 'Dual-Channel Bosch ABS', 'Stock Twin Exhausts', 'Zero Accident Record'],
      cover: GENERATED_ASSETS.interceptor650,
      has360: true,
      hasVideo: true,
      views: 495,
    },
    {
      id: 'veh-mt15-v2',
      slug: '2023-yamaha-mt-15-v2-chennai-tn09',
      brand: 'Yamaha',
      model: 'MT-15 V2',
      variant: 'USD Forks Traction Control',
      year: 2023,
      regYear: 2023,
      kmDriven: 8900,
      fuel: 'Petrol',
      engineCc: 155,
      color: 'Ice Fluo Vermilion',
      ownerCount: 1,
      regState: 'Tamil Nadu',
      rtoCode: 'TN-09',
      insuranceType: 'Comprehensive',
      insuranceValid: '2027-09-01',
      serviceHistory: 'Yamaha Blue Square Chennai records',
      conditionGrade: 'A',
      askingPrice: 148000,
      negotiable: 1,
      branchId: 'branch-che',
      locationCity: 'Chennai',
      status: 'Live',
      description:
        'Razor-sharp 155cc VVA streetfighter with golden USD forks, traction control, and aluminum swingarm. Stock condition with no aftermarket exhaust mods.',
      highlights: ['155cc Liquid-Cooled VVA', 'Traction Control + Dual ABS', 'Golden USD Front Forks', '48 km/l Fuel Economy'],
      cover: GENERATED_ASSETS.mt15,
      has360: false,
      hasVideo: false,
      views: 230,
    },
    {
      id: 'veh-apache-200',
      slug: '2022-tvs-apache-rtr-200-4v-pune-mh14',
      brand: 'TVS',
      model: 'Apache RTR 200 4V',
      variant: '3 Ride Modes Dual ABS',
      year: 2022,
      regYear: 2022,
      kmDriven: 16500,
      fuel: 'Petrol',
      engineCc: 197,
      color: 'Matte Blue',
      ownerCount: 1,
      regState: 'Maharashtra',
      rtoCode: 'MH-14',
      insuranceType: 'Comprehensive',
      insuranceValid: '2027-02-22',
      serviceHistory: 'TVS Authorized Wakad Service Center',
      conditionGrade: 'B',
      askingPrice: 112000,
      negotiable: 1,
      branchId: 'branch-pun',
      locationCity: 'Pune',
      status: 'Live',
      description:
        'Feature-packed Apache 200 4V with Sport/Urban/Rain ride modes, adjustable Showa suspension, and SmartXonnect telemetry.',
      highlights: ['3 Ride Modes', 'Adjustable Showa Forks', 'Slipper Clutch', 'SmartXonnect Bluetooth'],
      cover: await createDerivedStudioImage('veh-apache-200', GENERATED_ASSETS.duke390, '2022 TVS Apache RTR 200 4V · MH-14 Pune', '#2563EB'),
      has360: false,
      hasVideo: false,
      views: 178,
    },
    {
      id: 'veh-ola-s1pro',
      slug: '2023-ola-s1-pro-gen2-bengaluru-ka04',
      brand: 'Ola Electric',
      model: 'S1 Pro Gen 2',
      variant: '4 kWh Hyper Mode',
      year: 2023,
      regYear: 2023,
      kmDriven: 5400,
      fuel: 'Electric',
      engineCc: 0,
      color: 'Jet Black',
      ownerCount: 1,
      regState: 'Karnataka',
      rtoCode: 'KA-04',
      insuranceType: 'Comprehensive EV',
      insuranceValid: '2027-11-11',
      serviceHistory: 'MoveOS 4 updated, belt & motor inspected',
      conditionGrade: 'A',
      askingPrice: 104000,
      negotiable: 1,
      branchId: 'branch-blr',
      locationCity: 'Bengaluru',
      status: 'Live',
      description:
        'Gen 2 flat-floorboard S1 Pro delivering 150 km real-world range in Eco/Normal modes. Includes portable home charger and under-seat helmet storage.',
      highlights: ['Gen 2 Flat Floorboard', '195 km IDC Range', 'MoveOS 4 Hill Hold', 'Portable Charger Included'],
      cover: GENERATED_ASSETS.olaS1Pro,
      has360: false,
      hasVideo: false,
      views: 265,
    },
    {
      id: 'veh-dominar-400',
      slug: '2021-bajaj-dominar-400-ug-chennai-tn01',
      brand: 'Bajaj',
      model: 'Dominar 400 UG',
      variant: 'Touring Factory Kit',
      year: 2021,
      regYear: 2021,
      kmDriven: 19200,
      fuel: 'Petrol',
      engineCc: 373,
      color: 'Aurora Green',
      ownerCount: 2,
      regState: 'Tamil Nadu',
      rtoCode: 'TN-01',
      insuranceType: 'Comprehensive',
      insuranceValid: '2027-05-05',
      serviceHistory: 'Bajaj Probiking Mount Road service history',
      conditionGrade: 'B',
      askingPrice: 162000,
      negotiable: 0,
      branchId: 'branch-che',
      locationCity: 'Chennai',
      status: 'Reserved',
      description:
        'Highway tourer equipped with factory tall visor, leg guard, and luggage rack. Currently reserved with token advance; enquiries open for waitlist.',
      highlights: ['40 PS Liquid-Cooled', 'Factory Touring Accessories', 'USD Front Forks', 'Dual-Channel ABS'],
      cover: await createDerivedStudioImage('veh-dominar-400', GENERATED_ASSETS.classic350, '2021 Bajaj Dominar 400 UG · Reserved', '#B45309'),
      has360: false,
      hasVideo: false,
      views: 310,
    },
    {
      id: 'veh-access-125',
      slug: '2023-suzuki-access-125-pune-mh12',
      brand: 'Suzuki',
      model: 'Access 125',
      variant: 'Ride Connect Disc Alloy',
      year: 2023,
      regYear: 2023,
      kmDriven: 7300,
      fuel: 'Petrol',
      engineCc: 124,
      color: 'Metallic Matte Black',
      ownerCount: 1,
      regState: 'Maharashtra',
      rtoCode: 'MH-12',
      insuranceType: 'Comprehensive',
      insuranceValid: '2027-10-12',
      serviceHistory: 'Suzuki Authorized Kothrud 3-service history',
      conditionGrade: 'A',
      askingPrice: 76000,
      negotiable: 1,
      branchId: 'branch-pun',
      locationCity: 'Pune',
      status: 'Live',
      description:
        'Punchy 124cc commuter scooter with external fuel filler, digital Bluetooth turn-by-turn console, and generous floorboard space.',
      highlights: ['124cc Refuel-Outside Convenience', 'Front Disc Brake', 'Bluetooth Navigation', 'Single Owner Pune'],
      cover: await createDerivedStudioImage('veh-access-125', GENERATED_ASSETS.activa6g, '2023 Suzuki Access 125 · MH-12 Pune', '#15803D'),
      has360: false,
      hasVideo: false,
      views: 194,
    },
    {
      id: 'veh-himalayan-411',
      slug: '2020-royal-enfield-himalayan-411-bengaluru-ka02',
      brand: 'Royal Enfield',
      model: 'Himalayan 411',
      variant: 'BS6 Switchable ABS',
      year: 2020,
      regYear: 2020,
      kmDriven: 22800,
      fuel: 'Petrol',
      engineCc: 411,
      color: 'Pine Green',
      ownerCount: 1,
      regState: 'Karnataka',
      rtoCode: 'KA-02',
      insuranceType: 'Comprehensive',
      insuranceValid: '2027-01-30',
      serviceHistory: 'Full RE Electronic City service record',
      conditionGrade: 'B',
      askingPrice: 169000,
      negotiable: 0,
      branchId: 'branch-blr',
      locationCity: 'Bengaluru',
      status: 'Sold',
      description: 'Sold to an adventure rider in Mysuru within 6 days of listing. Inspected and RC transferred seamlessly.',
      highlights: ['Switchable Rear ABS', 'Long-Travel Suspension', 'Sold in 6 Days', 'RC Transferred'],
      cover: GENERATED_ASSETS.himalayan411,
      has360: false,
      hasVideo: false,
      views: 620,
      soldAt: '2026-11-28T11:30:00.000Z',
    },
    {
      id: 'veh-cb350-hness',
      slug: '2022-honda-cb350-hness-chennai-tn10',
      brand: 'Honda',
      model: 'CB350 Hness',
      variant: 'DLX Pro Dual-Tone',
      year: 2022,
      regYear: 2022,
      kmDriven: 12100,
      fuel: 'Petrol',
      engineCc: 348,
      color: 'Matte Marshal Green',
      ownerCount: 1,
      regState: 'Tamil Nadu',
      rtoCode: 'TN-10',
      insuranceType: 'Comprehensive',
      insuranceValid: '2027-07-08',
      serviceHistory: 'Honda BigWing Guindy full log',
      conditionGrade: 'A',
      askingPrice: 174000,
      negotiable: 0,
      branchId: 'branch-che',
      locationCity: 'Chennai',
      status: 'Sold',
      description: 'Sold via BigWing-certified inspection in Chennai within 4 days of publishing.',
      highlights: ['Honda Selectable Torque Control', 'Slipper Clutch', 'Sold in 4 Days', 'BigWing History'],
      cover: await createDerivedStudioImage('veh-cb350-hness', GENERATED_ASSETS.interceptor650, '2022 Honda CB350 Hness · SOLD', '#374151'),
      has360: false,
      hasVideo: false,
      views: 515,
      soldAt: '2026-12-01T14:20:00.000Z',
    },
    {
      id: 'veh-hunter-350',
      slug: '2024-royal-enfield-hunter-350-bengaluru-ka01',
      brand: 'Royal Enfield',
      model: 'Hunter 350',
      variant: 'Metro Rebel Blue Dual ABS',
      year: 2024,
      regYear: 2024,
      kmDriven: 4800,
      fuel: 'Petrol',
      engineCc: 349,
      color: 'Rebel Blue',
      ownerCount: 1,
      regState: 'Karnataka',
      rtoCode: 'KA-01',
      insuranceType: 'Comprehensive Zero-Dep',
      insuranceValid: '2028-02-14',
      serviceHistory: 'Authorized RE Koramangala 2-service log',
      conditionGrade: 'A',
      askingPrice: 154000,
      negotiable: 1,
      branchId: 'branch-blr',
      locationCity: 'Bengaluru',
      status: 'Live',
      description:
        'Nimble city roadster with Tripper navigation pod, factory sump guard, and spotless Rebel Blue paint. First-owner Bengaluru registration with valid zero-dep insurance.',
      highlights: ['349cc J-Series Torque', 'Dual-Channel ABS + Alloys', 'Under Factory Warranty', 'Tripper Nav Pod'],
      cover: GENERATED_ASSETS.hunter350,
      has360: true,
      hasVideo: false,
      views: 342,
    },
    {
      id: 'veh-speed-400',
      slug: '2023-triumph-speed-400-bengaluru-ka03',
      brand: 'Triumph',
      model: 'Speed 400',
      variant: 'TR-Series 40 PS USD ABS',
      year: 2023,
      regYear: 2023,
      kmDriven: 3200,
      fuel: 'Petrol',
      engineCc: 398,
      color: 'Carnival Red',
      ownerCount: 1,
      regState: 'Karnataka',
      rtoCode: 'KA-03',
      insuranceType: 'Comprehensive Zero-Dep',
      insuranceValid: '2028-09-20',
      serviceHistory: 'Keerthi Triumph Bengaluru 1st & 2nd service done',
      conditionGrade: 'A',
      askingPrice: 218000,
      negotiable: 1,
      branchId: 'branch-blr',
      locationCity: 'Bengaluru',
      status: 'Live',
      description:
        'Near-new Carnival Red Triumph Speed 400 with golden 43mm USD forks, traction control, brushed twin-skin stainless exhaust, and showroom bar-end mirrors.',
      highlights: ['398cc 40 PS Liquid-Cooled', '43mm Golden USD Forks', 'Ride-by-Wire + Traction Control', 'Showroom Condition'],
      cover: GENERATED_ASSETS.speed400,
      has360: true,
      hasVideo: false,
      views: 468,
    },
    {
      id: 'veh-tvs-iqube',
      slug: '2023-tvs-iqube-st-electric-chennai-tn09',
      brand: 'TVS',
      model: 'iQube ST',
      variant: '3.4 kWh SmartXonnect TFT',
      year: 2023,
      regYear: 2023,
      kmDriven: 6100,
      fuel: 'Electric',
      engineCc: 0,
      color: 'Titanium Grey Matte',
      ownerCount: 1,
      regState: 'Tamil Nadu',
      rtoCode: 'TN-09',
      insuranceType: 'Comprehensive EV',
      insuranceValid: '2027-12-05',
      serviceHistory: 'TVS iQube Adyar EV diagnostics 97% battery health',
      conditionGrade: 'A',
      askingPrice: 112000,
      negotiable: 1,
      branchId: 'branch-che',
      locationCity: 'Chennai',
      status: 'Live',
      description:
        'Family-friendly TVS iQube EV with whisper-quiet Bosch hub motor, 32L under-seat dual-helmet storage, reverse park assist, and portable 950W charger.',
      highlights: ['32L Dual-Helmet Boot', '97% Battery Health Report', 'Reverse Park Assist', '100 km Real Urban Range'],
      cover: GENERATED_ASSETS.tvsIqube,
      has360: true,
      hasVideo: false,
      views: 274,
    },
    {
      id: 'veh-gixxer-sf250',
      slug: '2023-suzuki-gixxer-sf-250-pune-mh12',
      brand: 'Suzuki',
      model: 'Gixxer SF 250',
      variant: 'SOCS Oil-Cooled Dual ABS',
      year: 2023,
      regYear: 2023,
      kmDriven: 9400,
      fuel: 'Petrol',
      engineCc: 249,
      color: 'Metallic Triton Blue',
      ownerCount: 1,
      regState: 'Maharashtra',
      rtoCode: 'MH-12',
      insuranceType: 'Comprehensive',
      insuranceValid: '2027-08-28',
      serviceHistory: 'Suzuki Kothrud full 3-service history',
      conditionGrade: 'A',
      askingPrice: 164000,
      negotiable: 1,
      branchId: 'branch-pun',
      locationCity: 'Pune',
      status: 'Live',
      description:
        'Clean, never-dropped Gixxer SF 250 sport-tourer featuring Suzuki oil cooling, clip-on ergonomics, twin-port muffler, and dual-channel ABS.',
      highlights: ['249cc 26.5 PS SOCS Engine', 'Dual-Channel ABS', 'Sport-Touring Clip-Ons', 'Stock Fairing & Exhaust'],
      cover: GENERATED_ASSETS.gixxerSf250,
      has360: true,
      hasVideo: false,
      views: 251,
    },
    {
      id: 'veh-chetak-ev',
      slug: '2024-bajaj-chetak-premium-pune-mh14',
      brand: 'Bajaj',
      model: 'Chetak Premium',
      variant: 'TecPac Metal Body 3.2 kWh',
      year: 2024,
      regYear: 2024,
      kmDriven: 2900,
      fuel: 'Electric',
      engineCc: 0,
      color: 'Brooklyn Black',
      ownerCount: 1,
      regState: 'Maharashtra',
      rtoCode: 'MH-14',
      insuranceType: 'Comprehensive EV',
      insuranceValid: '2028-04-12',
      serviceHistory: 'Bajaj Chetak Experience Center Pune inspected',
      conditionGrade: 'A',
      askingPrice: 108000,
      negotiable: 1,
      branchId: 'branch-pun',
      locationCity: 'Pune',
      status: 'Live',
      description:
        'All-steel body Chetak Premium with active TecPac (Hill Hold, Sport Mode, TFT turn-by-turn nav) and onboard 800W charger. Barely 2,900 km on odo.',
      highlights: ['All-Steel IP67 Metal Body', 'Active TecPac Unlocked', 'Onboard Charger', 'Zero Scratches'],
      cover: await createDerivedStudioImage('veh-chetak-ev', GENERATED_ASSETS.tvsIqube, '2024 Bajaj Chetak Premium · MH-14 Pune', '#0F766E'),
      has360: false,
      hasVideo: false,
      views: 198,
    },
    {
      id: 'veh-r15-v4',
      slug: '2022-yamaha-r15-v4-m-chennai-tn07',
      brand: 'Yamaha',
      model: 'R15 V4 M',
      variant: 'Quickshifter + Traction Control',
      year: 2022,
      regYear: 2022,
      kmDriven: 10800,
      fuel: 'Petrol',
      engineCc: 155,
      color: 'Metallic Grey / Racing Blue',
      ownerCount: 1,
      regState: 'Tamil Nadu',
      rtoCode: 'TN-07',
      insuranceType: 'Comprehensive',
      insuranceValid: '2027-06-15',
      serviceHistory: 'Yamaha Blue Square OMR Chennai log',
      conditionGrade: 'A',
      askingPrice: 158000,
      negotiable: 1,
      branchId: 'branch-che',
      locationCity: 'Chennai',
      status: 'Live',
      description:
        'Factory Quickshifter R15M edition with anodized blue fork caps, Y-Connect Bluetooth console, traction control, and clean unmolested Deltabox chassis.',
      highlights: ['Factory Quickshifter + VVA', 'Assist & Slipper Clutch', 'Traction Control + Dual ABS', 'Y-Connect Telemetry'],
      cover: await createDerivedStudioImage('veh-r15-v4', GENERATED_ASSETS.gixxerSf250, '2022 Yamaha R15 V4 M · TN-07 Chennai', '#1D4ED8'),
      has360: false,
      hasVideo: false,
      views: 312,
    },
  ];

  const insertVehicle = db.prepare(`
    INSERT OR IGNORE INTO vehicles (
      id, slug, brand, model, variant, year, reg_year, km_driven, fuel, engine_cc, color,
      owner_count, reg_state, rto_code, insurance_type, insurance_valid_until, rc_available,
      service_history, accident_free, condition_grade, asking_price, negotiable, branch_id,
      location_city, status, description, highlights_json, inspection_json, cover_image_url,
      plate_blur_enabled, views_count, video_plays_count, spin_interactions_count, sold_at,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)
  `);

  const insertImage = db.prepare(`
    INSERT INTO vehicle_images (
      id, vehicle_id, original_path, thumb_url, medium_url, large_url,
      category, angle_deg, sort_order, is_cover, plate_blurred, width, height, size_bytes, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1200, 900, 180000, ?)
  `);

  for (const b of sampleBikes) {
    const alreadyExists = db.prepare(`SELECT id FROM vehicles WHERE id = ?`).get(b.id);
    if (alreadyExists) {
      continue;
    }
    const inspection = {
      engineCompression: 'Passed (100% nominal)',
      frameAlignment: 'Laser verified straight',
      brakesAndPads: b.conditionGrade === 'A' ? '85% life remaining' : '70% life remaining',
      tyresFrontRear: b.conditionGrade === 'A' ? '80% / 85% tread' : '65% / 70% tread',
      electricalsAndBattery: '12.8V resting · All lights nominal',
      chassisAndEngineMatch: 'Verified against Parivahan RC',
    };

    insertVehicle.run(
      b.id,
      b.slug,
      b.brand,
      b.model,
      b.variant,
      b.year,
      b.regYear,
      b.kmDriven,
      b.fuel,
      b.engineCc,
      b.color,
      b.ownerCount,
      b.regState,
      b.rtoCode,
      b.insuranceType,
      b.insuranceValid,
      b.serviceHistory,
      b.conditionGrade,
      b.askingPrice,
      b.negotiable,
      b.branchId,
      b.locationCity,
      b.status,
      b.description,
      JSON.stringify(b.highlights),
      JSON.stringify(inspection),
      b.cover,
      b.views,
      Math.round(b.views * 0.35),
      Math.round(b.views * 0.42),
      b.soldAt || null,
      now,
      now
    );

    const origFile = b.cover.startsWith('/src/assets/')
      ? path.resolve(process.cwd(), b.cover.slice(1))
      : path.resolve(STORAGE_DIRS.root, b.cover.slice(1));
    const {frontUrl, detailUrl} = await createStudioGalleryAngles(b.id, origFile);

    insertImage.run(
      crypto.randomUUID(),
      b.id,
      origFile,
      b.cover,
      b.cover,
      b.cover,
      'left',
      0,
      0,
      1,
      now
    );
    insertImage.run(
      crypto.randomUUID(),
      b.id,
      origFile,
      frontUrl,
      frontUrl,
      frontUrl,
      'front',
      45,
      1,
      0,
      now
    );
    insertImage.run(
      crypto.randomUUID(),
      b.id,
      origFile,
      detailUrl,
      detailUrl,
      detailUrl,
      'odometer',
      90,
      2,
      0,
      now
    );

    if (b.has360) {
      try {
        const spin = await generateStudio360FramesFromCover(b.id, origFile, 24);
        const hotspots = [
          {
            id: crypto.randomUUID(),
            frameIndex: 2,
            xPercent: 52,
            yPercent: 48,
            title: 'Clean Fuel Tank & Paint',
            note: 'Factory original paint verified with thickness gauge — zero repaints.',
          },
          {
            id: crypto.randomUUID(),
            frameIndex: 8,
            xPercent: 38,
            yPercent: 64,
            title: 'Front Disc & Tyres',
            note: '80%+ tread remaining; brake fluid flushed during 36-point inspection.',
          },
          {
            id: crypto.randomUUID(),
            frameIndex: 16,
            xPercent: 62,
            yPercent: 58,
            title: 'Engine Casing & Exhaust',
            note: 'Zero oil seepage; cold-start compression checked.',
          },
        ];
        db.prepare(
          `INSERT INTO spin_360 (vehicle_id, mode, frame_urls_json, thumb_urls_json, hotspots_json, coverage_score, gaps_warning, updated_at)
           VALUES (?, 'SPIN_360', ?, ?, ?, 100, '', ?)
           ON CONFLICT(vehicle_id) DO NOTHING`
        ).run(
          b.id,
          JSON.stringify(spin.frameUrls),
          JSON.stringify(spin.thumbUrls),
          JSON.stringify(hotspots),
          now
        );
      } catch (err) {
        logger.warn({vehicleId: b.id, err}, 'Could not generate studio 360 seed frames');
      }
    } else {
      db.prepare(
        `INSERT INTO spin_360 (vehicle_id, mode, frame_urls_json, thumb_urls_json, hotspots_json, coverage_score, gaps_warning, updated_at)
         VALUES (?, 'PHOTO_TOUR', ?, ?, '[]', 25, 'Photo tour mode (fewer than 24 walk-around frames)', ?)
         ON CONFLICT(vehicle_id) DO NOTHING`
      ).run(b.id, JSON.stringify([b.cover]), JSON.stringify([b.cover]), now);
    }
  }

  // Enqueue 1 real FFmpeg promo video on startup for the flagship bike if not yet generated.
  // Off by default: FFmpeg encoding is memory/CPU heavy and can OOM small free-tier
  // instances. Set SEED_VIDEO=true on a machine with headroom (or trigger it from the
  // admin console after upload).
  const hasSeedVideoJob = db.prepare(`SELECT id FROM video_jobs WHERE vehicle_id = 'veh-classic-350' LIMIT 1`).get();
  if (!hasSeedVideoJob && process.env.SEED_VIDEO === 'true') {
    try {
      await enqueueVideoGeneration({
        vehicleId: 'veh-classic-350',
        templateStyle: 'Clean',
        musicTrackId: 'track-ambient',
        voiceoverEnabled: false,
      });
    } catch (err) {
      logger.warn({err}, 'Seed video enqueue warning');
    }
  }

  // Seed demo Super Admin user if none exists (handled early above).

  // Seed sample demo leads (test rides & trade-ins) if empty
  const testRideCount = (db.prepare(`SELECT COUNT(*) as c FROM test_rides`).get() as {c: number}).c;
  if (testRideCount === 0) {
    const buyer1Id = 'user-demo-buyer-priya';
    const buyer2Id = 'user-demo-buyer-arjun';
    const defaultPw = await hashPassword('DakshinBuyer2026!');

    db.prepare(
      `INSERT OR IGNORE INTO users (id, email, name, phone_enc, role, password_hash, email_verified, phone_verified, mfa_enabled, created_at, updated_at)
       VALUES (?, 'priya.v@example.in', 'Priya Venkatesh', ?, 'BUYER', ?, 1, 1, 0, ?, ?)`
    ).run(buyer1Id, encryptField('+91 98450 67890'), defaultPw, now, now);

    db.prepare(
      `INSERT OR IGNORE INTO users (id, email, name, phone_enc, role, password_hash, email_verified, phone_verified, mfa_enabled, created_at, updated_at)
       VALUES (?, 'arjun.nair@example.in', 'Arjun Nair', ?, 'BUYER', ?, 1, 1, 0, ?, ?)`
    ).run(buyer2Id, encryptField('+91 98220 54321'), defaultPw, now, now);

    const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    const dayAfter = new Date(Date.now() + 172800000).toISOString().slice(0, 10);

    db.prepare(
      `INSERT INTO test_rides (id, vehicle_id, user_id, branch_id, preferred_date, preferred_slot, buyer_phone_enc, status, notes, created_at, updated_at)
       VALUES (?, 'veh-speed-400', ?, 'branch-blr', ?, '11:00 AM – 12:30 PM', ?, 'Confirmed', 'Customer has verified driving license and helmet.', ?, ?)`
    ).run(
      'tr-seed-01',
      buyer1Id,
      tomorrow,
      encryptField('+91 98450 67890'),
      now,
      now
    );

    db.prepare(
      `INSERT INTO test_rides (id, vehicle_id, user_id, branch_id, preferred_date, preferred_slot, buyer_phone_enc, status, notes, created_at, updated_at)
       VALUES (?, 'veh-duke-390', ?, 'branch-blr', ?, '03:00 PM – 04:30 PM', ?, 'Requested', 'Looking to upgrade from 150cc commuter bike.', ?, ?)`
    ).run(
      'tr-seed-02',
      buyer2Id,
      dayAfter,
      encryptField('+91 98220 54321'),
      now,
      now
    );
  }

  const tradeInCount = (db.prepare(`SELECT COUNT(*) as c FROM trade_in_leads`).get() as {c: number}).c;
  if (tradeInCount === 0) {
    db.prepare(
      `INSERT INTO trade_in_leads (
        id, user_id, owner_name, owner_email, owner_phone_enc, brand, model, year, km_driven,
        reg_city, expected_price, condition_notes, pipeline_status, created_at, updated_at
      ) VALUES (?, NULL, 'Karthik Sundaram', 'karthik.sundaram@example.in', ?, 'Bajaj', 'Pulsar NS200', 2021, 18500, 'Bengaluru', 95000, 'Single owner, clean maintenance records, periodic service done at authorized centre.', 'Visit scheduled', ?, ?)`
    ).run(
      'tradein-seed-01',
      encryptField('+91 98401 98765'),
      now,
      now
    );

    db.prepare(
      `INSERT INTO trade_in_leads (
        id, user_id, owner_name, owner_email, owner_phone_enc, brand, model, year, km_driven,
        reg_city, expected_price, condition_notes, pipeline_status, created_at, updated_at
      ) VALUES (?, NULL, 'Vikram Mehta', 'vikram.mehta@example.in', ?, 'Yamaha', 'FZ-S Fi', 2022, 12000, 'Chennai', 88000, 'Excellent condition, minor scratches on exhaust shield.', 'New', ?, ?)`
    ).run(
      'tradein-seed-02',
      encryptField('+91 98401 22334'),
      now,
      now
    );
  }

  const enquiryCount = (db.prepare(`SELECT COUNT(*) as c FROM enquiries`).get() as {c: number}).c;
  if (enquiryCount === 0) {
    db.prepare(
      `INSERT INTO enquiries (id, vehicle_id, user_id, buyer_name, buyer_email, buyer_phone_enc, message, offer_price, pipeline_status, created_at, updated_at)
       VALUES (?, 'veh-classic-350', 'user-demo-buyer-priya', 'Priya Venkatesh', 'priya.v@example.in', ?, 'Hi, I am interested in this Classic 350. Can I pay a 10% token advance to reserve it until Saturday?', 172000, 'Contacted', ?, ?)`
    ).run(
      'enq-seed-01',
      encryptField('+91 98450 67890'),
      now,
      now
    );

    db.prepare(
      `INSERT INTO enquiries (id, vehicle_id, user_id, buyer_name, buyer_email, buyer_phone_enc, message, offer_price, pipeline_status, created_at, updated_at)
       VALUES (?, 'veh-speed-400', 'user-demo-buyer-arjun', 'Arjun Nair', 'arjun.nair@example.in', ?, 'Does this vehicle come with authorized service records and second key?', NULL, 'New', ?, ?)`
    ).run(
      'enq-seed-02',
      encryptField('+91 98220 54321'),
      now,
      now
    );
  }

  const wishlistCount = (db.prepare(`SELECT COUNT(*) as c FROM wishlists`).get() as {c: number}).c;
  if (wishlistCount === 0) {
    db.prepare(`INSERT OR IGNORE INTO wishlists (user_id, vehicle_id, created_at) VALUES ('user-demo-buyer-priya', 'veh-classic-350', ?)`).run(
      now
    );
    db.prepare(`INSERT OR IGNORE INTO wishlists (user_id, vehicle_id, created_at) VALUES ('user-demo-buyer-priya', 'veh-speed-400', ?)`).run(
      now
    );
  }
}
