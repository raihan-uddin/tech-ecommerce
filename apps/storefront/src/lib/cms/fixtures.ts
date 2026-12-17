import type { CmsCatalogue } from "./types.ts";

// Sample articles for tests and for screenshots. Served only when both
// E2E_CMS_FIXTURES=1 and E2E_MOCK=1, so a production process cannot show them.

function lexical(text: string, headings: string[] = []) {
  return {
    root: {
      type: "root",
      children: [
        ...headings
          .filter((heading) => heading.trim())
          .map((heading) => ({
            type: "heading",
            tag: "h2",
            children: [{ type: "text", text: heading }],
          })),
        { type: "paragraph", children: [{ type: "text", text }] },
      ],
    },
  };
}

function both<T>(en: T, bn: T): { en: T; bn: T } {
  return { en, bn };
}

type Sample = {
  slug: string;
  type: CmsCatalogue["posts"][number]["type"];
  featured?: boolean;
  updatedAt: string;
  title: { en: string; bn: string };
  excerpt: { en: string; bn: string };
  body: { en: string; bn: string };
  sections?: { en: string; bn: string }[];
  faqs?: { en: { question: string; answer: string }[]; bn: { question: string; answer: string }[] };
  related?: string[];
};

const samples: Sample[] = [
  {
    slug: "best-2mp-cameras",
    type: "buying-guide",
    featured: true,
    updatedAt: "2026-12-10T12:00:00.000+06:00",
    title: both("Best 2MP cameras for a small shop", "ছোট দোকানের জন্য সেরা 2MP ক্যামেরা"),
    excerpt: both(
      "What to check before you buy a 2 megapixel camera.",
      "2 মেগাপিক্সেল ক্যামেরা কেনার আগে যা দেখে নেবেন।",
    ),
    body: both(
      "A 2 megapixel camera is enough for a counter and a door.",
      "কাউন্টার ও দরজার জন্য 2 মেগাপিক্সেল ক্যামেরাই যথেষ্ট।",
    ),
    sections: [{ en: "What to check", bn: "যা দেখে নেবেন" }],
    faqs: {
      en: [{ question: "Is 2 megapixel enough?", answer: "Yes, for a counter and a door." }],
      bn: [{ question: "2 মেগাপিক্সেল কি যথেষ্ট?", answer: "কাউন্টার ও দরজার জন্য যথেষ্ট।" }],
    },
    related: ["dahua-ipc2100-2mp"],
  },
  {
    slug: "nvr-vs-xvr",
    type: "comparison",
    updatedAt: "2026-12-09T12:00:00.000+06:00",
    title: both("NVR or XVR: which recorder fits", "NVR না XVR: কোন রেকর্ডার মানানসই"),
    excerpt: both(
      "IP cameras need an NVR. Mixed sites often keep an XVR.",
      "IP ক্যামেরার জন্য NVR লাগে।",
    ),
    body: both("Pick an NVR when every camera is IP.", "সব ক্যামেরা IP হলে NVR নিন।"),
  },
  {
    slug: "dahua-4mp-review",
    type: "review",
    updatedAt: "2026-12-08T12:00:00.000+06:00",
    title: both("Dahua 4MP turret, reviewed", "Dahua 4MP টারেট রিভিউ"),
    excerpt: both("A week of night footage from one turret.", "এক সপ্তাহের রাতের ফুটেজ।"),
    body: both("The turret held a usable picture after dusk.", "সন্ধ্যায় ছবিটি ব্যবহারযোগ্য থাকে।"),
  },
  {
    slug: "install-a-camera",
    type: "how-to",
    updatedAt: "2026-12-07T12:00:00.000+06:00",
    title: both("How to point a camera at a door", "দরজায় ক্যামেরা বসানোর নিয়ম"),
    excerpt: both("Height, angle and the light behind the visitor.", "উচ্চতা, কোণ ও আলো।"),
    body: both(
      "Mount the camera above the door, aimed down.",
      "ক্যামেরাটি দরজার উপরে নিচের দিকে রাখুন।",
    ),
  },
  {
    slug: "poe-switch-news",
    type: "tech-news",
    updatedAt: "2026-12-06T12:00:00.000+06:00",
    title: both("What a PoE switch changes", "PoE সুইচ কী বদলায়"),
    excerpt: both("One cable for power and picture.", "পাওয়ার ও ছবির জন্য একটি ক্যাবল।"),
    body: both(
      "A PoE switch removes the power adapter at the camera.",
      "PoE সুইচে ক্যামেরার অ্যাডাপ্টার লাগে না।",
    ),
  },
  {
    slug: "december-deals",
    type: "deals",
    updatedAt: "2026-12-05T12:00:00.000+06:00",
    title: both("December camera deals", "ডিসেম্বরের ক্যামেরা ডিল"),
    excerpt: both("Kits we would still recommend at this price.", "এই দামেও যে কিট আমরা বলব।"),
    body: both(
      "These kits stay on the short list this month.",
      "এই কিটগুলো এই মাসের সংক্ষিপ্ত তালিকায়।",
    ),
  },
  {
    slug: "how-we-test",
    type: "methodology",
    updatedAt: "2026-12-04T12:00:00.000+06:00",
    title: both("How we test a camera", "আমরা ক্যামেরা কীভাবে পরীক্ষা করি"),
    excerpt: both("The checks behind every buying guide.", "প্রতিটি গাইডের পেছনের পরীক্ষা।"),
    body: both(
      "We record day and night, then compare the stills.",
      "দিন ও রাত রেকর্ড করে স্থির চিত্র তুলনা করি।",
    ),
  },
  {
    slug: "night-vision",
    type: "buying-guide",
    updatedAt: "2026-12-03T12:00:00.000+06:00",
    title: both("Night vision, in plain words", ""),
    excerpt: both("Infrared distance is not the same as a useful picture.", ""),
    body: both("A long infrared range can still look muddy.", ""),
  },
];

export function cmsFixturesOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.E2E_CMS_FIXTURES === "1" && env.E2E_MOCK === "1";
}

export function fixtureCatalogue(): CmsCatalogue {
  return {
    authors: [
      {
        slug: "staff",
        name: "Staff Writer",
        photo: null,
        role: both("CCTV technician", "সিসিটিভি টেকনিশিয়ান"),
        bio: both("Writes the buying guides for this shop.", "এই দোকানের কেনার গাইড লেখেন।"),
        expertise: both(["Cameras", "Recorders"], ["ক্যামেরা", "রেকর্ডার"]),
        howWeReview: both(
          "We test the cameras we sell.",
          "আমরা যে ক্যামেরা বিক্রি করি সেগুলো পরীক্ষা করি।",
        ),
        productsTested: 40,
        questionsAnswered: 120,
        social: { linkedin: "https://www.linkedin.com/in/example", youtube: null, x: null },
      },
    ],
    posts: samples.map((sample) => ({
      slug: sample.slug,
      type: sample.type,
      featured: sample.featured === true,
      publishedAt: sample.updatedAt,
      updatedAt: sample.updatedAt,
      authorSlug: "staff",
      authorName: "Staff Writer",
      title: sample.title,
      excerpt: sample.excerpt,
      readingMinutes: { en: 0, bn: 0 },
      bodyText: sample.body,
      body: {
        en: lexical(
          sample.body.en,
          (sample.sections ?? []).map((section) => section.en),
        ),
        bn: sample.body.bn
          ? lexical(
              sample.body.bn,
              (sample.sections ?? []).map((section) => section.bn),
            )
          : null,
      },
      faqs: sample.faqs ?? { en: [], bn: [] },
      seoTitle: { en: "", bn: "" },
      seoDescription: { en: "", bn: "" },
      relatedHandles: sample.related ?? [],
      cover: null,
      shareImage: { en: null, bn: null },
    })),
  };
}
