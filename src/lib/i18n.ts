export type Locale = 'en' | 'hi' | 'ta';

const DICT: Record<Locale, Record<string, string>> = {
  en: {
    nav_showroom: 'Showroom',
    nav_inventory: 'Inventory',
    nav_sell: 'Sell Bike',
    nav_compare: 'Compare',
    nav_account: 'Account',
    hero_title: 'Pre-owned motorcycles, inspected to factory spec.',
    hero_sub:
      'Every bike undergoes a 36-point mechanical audit, Parivahan RC check, and 360° studio walk-around before going live.',
    search_placeholder: 'Search Royal Enfield, Duke 390, Ather, Bengaluru...',
    browse_inventory: 'Browse Inventory',
    featured_heading: 'Ready to Ride',
    recently_sold: 'Recently Sold',
    emi_calculator: 'EMI Calculator',
    book_test_ride: 'Book Test Ride',
    send_enquiry: 'Send Enquiry',
    whatsapp_chat: 'WhatsApp',
    compare_bikes: 'Compare Motorcycles',
    photo_tour: 'Photo Tour',
    spin_360: '360° Walk-Around',
    promo_video: 'Promo Video',
  },
  hi: {
    nav_showroom: 'शोरूम',
    nav_inventory: 'इन्वेंटरी',
    nav_sell: 'बाइक बेचें',
    nav_compare: 'तुलना करें',
    nav_account: 'खाता',
    hero_title: 'प्रमाणित सेकंड-हैंड मोटरसाइकिल और स्कूटर।',
    hero_sub:
      'हर वाहन की 36-पॉइंट मैकेनिकल जांच, आरसी सत्यापन और 360° स्टूडियो व्यू के साथ पारदर्शी बिक्री।',
    search_placeholder: 'रॉयल एनफील्ड, ड्यूक 390, एथर, बेंगलुरु खोजें...',
    browse_inventory: 'सभी बाइक देखें',
    featured_heading: 'तुरंत डिलीवरी के लिए तैयार',
    recently_sold: 'हाल ही में बेची गई',
    emi_calculator: 'ईएमआई कैलकुलेटर',
    book_test_ride: 'टेस्ट राइड बुक करें',
    send_enquiry: 'पूछताछ भेजें',
    whatsapp_chat: 'व्हाट्सएप',
    compare_bikes: 'बाइक की तुलना करें',
    photo_tour: 'फोटो टूर',
    spin_360: '360° वॉक-अराउंड',
    promo_video: 'प्रोमो वीडियो',
  },
  ta: {
    nav_showroom: 'ஷோரூம்',
    nav_inventory: 'வாகனங்கள்',
    nav_sell: 'பைக் விற்க',
    nav_compare: 'ஒப்பிடு',
    nav_account: 'கணக்கு',
    hero_title: 'சான்றளிக்கப்பட்ட பயன்படுத்திய பைக்குகள் மற்றும் ஸ்கூட்டர்கள்.',
    hero_sub:
      'ஒவ்வொரு வாகனமும் 36-புள்ளி பரிசோதனை, RC சரிபார்ப்பு மற்றும் 360° காட்சியுடன் வழங்கப்படுகிறது.',
    search_placeholder: 'Royal Enfield, Duke 390, Ather, சென்னை தேடுங்கள்...',
    browse_inventory: 'வாகனங்களைப் பார்க்க',
    featured_heading: 'சவாரிக்கு தயார்',
    recently_sold: 'சமீபத்தில் விற்கப்பட்டவை',
    emi_calculator: 'EMI கணக்கீடு',
    book_test_ride: 'டெஸ்ட் ரைடு பதிவு',
    send_enquiry: 'விசாரணை அனுப்பு',
    whatsapp_chat: 'வாட்ஸ்அப்',
    compare_bikes: 'பைக்குகளை ஒப்பிடு',
    photo_tour: 'புகைப்பட சுற்றுலா',
    spin_360: '360° காட்சி',
    promo_video: 'வீடியோ',
  },
};

export function t(locale: Locale, key: string): string {
  return DICT[locale]?.[key] || DICT.en[key] || key;
}
