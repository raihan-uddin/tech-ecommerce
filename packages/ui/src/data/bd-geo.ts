// Bangladesh divisions (8) and districts (64), English and বাংলা names.
// Small, static and stable, so it ships with the UI kit for the checkout
// address cascade (issue 206). Upazila / thana lists are larger and come from
// the backend dataset; the app passes them to <AddressFields areas>.
// Bangla spellings: official forms used by the district portals (*.gov.bd), checked by the
// localization specialist (3 Dec 2026).

export interface BdPlace {
  id: string;
  en: string;
  bn: string;
}

export interface BdDivision extends BdPlace {
  districts: readonly BdPlace[];
}

const d = (id: string, en: string, bn: string): BdPlace => ({ id, en, bn });

export const BD_DIVISIONS: readonly BdDivision[] = [
  {
    ...d("barishal", "Barishal", "বরিশাল"),
    districts: [
      d("barguna", "Barguna", "বরগুনা"),
      d("barishal", "Barishal", "বরিশাল"),
      d("bhola", "Bhola", "ভোলা"),
      d("jhalokati", "Jhalokati", "ঝালকাঠি"),
      d("patuakhali", "Patuakhali", "পটুয়াখালী"),
      d("pirojpur", "Pirojpur", "পিরোজপুর"),
    ],
  },
  {
    ...d("chattogram", "Chattogram", "চট্টগ্রাম"),
    districts: [
      d("bandarban", "Bandarban", "বান্দরবান"),
      d("brahmanbaria", "Brahmanbaria", "ব্রাহ্মণবাড়িয়া"),
      d("chandpur", "Chandpur", "চাঁদপুর"),
      d("chattogram", "Chattogram", "চট্টগ্রাম"),
      d("coxs-bazar", "Cox's Bazar", "কক্সবাজার"),
      d("cumilla", "Cumilla", "কুমিল্লা"),
      d("feni", "Feni", "ফেনী"),
      d("khagrachhari", "Khagrachhari", "খাগড়াছড়ি"),
      d("lakshmipur", "Lakshmipur", "লক্ষ্মীপুর"),
      d("noakhali", "Noakhali", "নোয়াখালী"),
      d("rangamati", "Rangamati", "রাঙ্গামাটি"),
    ],
  },
  {
    ...d("dhaka", "Dhaka", "ঢাকা"),
    districts: [
      d("dhaka", "Dhaka", "ঢাকা"),
      d("faridpur", "Faridpur", "ফরিদপুর"),
      d("gazipur", "Gazipur", "গাজীপুর"),
      d("gopalganj", "Gopalganj", "গোপালগঞ্জ"),
      d("kishoreganj", "Kishoreganj", "কিশোরগঞ্জ"),
      d("madaripur", "Madaripur", "মাদারীপুর"),
      d("manikganj", "Manikganj", "মানিকগঞ্জ"),
      d("munshiganj", "Munshiganj", "মুন্সীগঞ্জ"),
      d("narayanganj", "Narayanganj", "নারায়ণগঞ্জ"),
      d("narsingdi", "Narsingdi", "নরসিংদী"),
      d("rajbari", "Rajbari", "রাজবাড়ী"),
      d("shariatpur", "Shariatpur", "শরীয়তপুর"),
      d("tangail", "Tangail", "টাঙ্গাইল"),
    ],
  },
  {
    ...d("khulna", "Khulna", "খুলনা"),
    districts: [
      d("bagerhat", "Bagerhat", "বাগেরহাট"),
      d("chuadanga", "Chuadanga", "চুয়াডাঙ্গা"),
      d("jashore", "Jashore", "যশোর"),
      d("jhenaidah", "Jhenaidah", "ঝিনাইদহ"),
      d("khulna", "Khulna", "খুলনা"),
      d("kushtia", "Kushtia", "কুষ্টিয়া"),
      d("magura", "Magura", "মাগুরা"),
      d("meherpur", "Meherpur", "মেহেরপুর"),
      d("narail", "Narail", "নড়াইল"),
      d("satkhira", "Satkhira", "সাতক্ষীরা"),
    ],
  },
  {
    ...d("mymensingh", "Mymensingh", "ময়মনসিংহ"),
    districts: [
      d("jamalpur", "Jamalpur", "জামালপুর"),
      d("mymensingh", "Mymensingh", "ময়মনসিংহ"),
      d("netrokona", "Netrokona", "নেত্রকোণা"),
      d("sherpur", "Sherpur", "শেরপুর"),
    ],
  },
  {
    ...d("rajshahi", "Rajshahi", "রাজশাহী"),
    districts: [
      d("bogura", "Bogura", "বগুড়া"),
      d("chapainawabganj", "Chapainawabganj", "চাঁপাইনবাবগঞ্জ"),
      d("joypurhat", "Joypurhat", "জয়পুরহাট"),
      d("naogaon", "Naogaon", "নওগাঁ"),
      d("natore", "Natore", "নাটোর"),
      d("pabna", "Pabna", "পাবনা"),
      d("rajshahi", "Rajshahi", "রাজশাহী"),
      d("sirajganj", "Sirajganj", "সিরাজগঞ্জ"),
    ],
  },
  {
    ...d("rangpur", "Rangpur", "রংপুর"),
    districts: [
      d("dinajpur", "Dinajpur", "দিনাজপুর"),
      d("gaibandha", "Gaibandha", "গাইবান্ধা"),
      d("kurigram", "Kurigram", "কুড়িগ্রাম"),
      d("lalmonirhat", "Lalmonirhat", "লালমনিরহাট"),
      d("nilphamari", "Nilphamari", "নীলফামারী"),
      d("panchagarh", "Panchagarh", "পঞ্চগড়"),
      d("rangpur", "Rangpur", "রংপুর"),
      d("thakurgaon", "Thakurgaon", "ঠাকুরগাঁও"),
    ],
  },
  {
    ...d("sylhet", "Sylhet", "সিলেট"),
    districts: [
      d("habiganj", "Habiganj", "হবিগঞ্জ"),
      d("moulvibazar", "Moulvibazar", "মৌলভীবাজার"),
      d("sunamganj", "Sunamganj", "সুনামগঞ্জ"),
      d("sylhet", "Sylhet", "সিলেট"),
    ],
  },
];

export function districtsOf(divisionId: string): readonly BdPlace[] {
  return BD_DIVISIONS.find((x) => x.id === divisionId)?.districts ?? [];
}
