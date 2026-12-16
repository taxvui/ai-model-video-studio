// Cross-verified against:
// 1. https://kling.ai/document-api/api/effects/video-effects.md (OpenAPI enum: 219 schema-verified scenes = 204 single + 15 dual)
// 2. https://kling.ai/document-api/api/effects/templates (Effects Center showcase rolling additions)
export type KlingEffectCategory =
  | "ecommerce_fashion"
  | "shot_transition"
  | "style_lab"
  | "couple_gift"
  | "ai_dance"
  | "morph_fantasy"
  | "sports_action"
  | "quirk_viral"
  | "festival"
  | "pet";

export type KlingEffectVerificationStatus =
  | "schema_verified"
  | "showcase_unverified"
  | "deprecated";

export interface KlingEffectTemplate {
  scene: string;
  title: string;
  category: KlingEffectCategory;
  inputType: "single" | "dual";
  coverUrl?: string;
  badge?: "NEW" | "HOT";
  deprecated?: boolean;
}

export interface EnrichedKlingEffectTemplate extends KlingEffectTemplate {
  verificationStatus: KlingEffectVerificationStatus;
  isActive: boolean;
}

/**
 * The 9 newest Effects Center showcase templates (`templates` web catalog) that have not yet been
 * added to the formal `POST /v1/videos/effects` markdown enum table (`video-effects.md`, 219 scenes).
 * Marked `showcase_unverified` so UI & validation warn users honestly and isolate per-task errors.
 */
export const SHOWCASE_UNVERIFIED_EFFECT_SCENES = new Set<string>([
  "bottle_transform",
  "wave_rider",
  "sunbathing",
  "window_down_blow",
  "birthday_dress_up",
  "furry_birthday",
  "giant_pet_hug",
  "pet_press_conference",
  "pet_train",
]);

export const DEPRECATED_EFFECT_SCENES = new Set<string>([]);

export const KLING_EFFECTS_CATALOG_PROVENANCE = {
  lastVerifiedDate: "2026-12-16",
  apiReferenceUrl: "https://kling.ai/document-api/api/effects/video-effects",
  showcaseCatalogUrl: "https://kling.ai/document-api/api/effects/templates",
  defaultRecommendedScene: "glamour_photo_shoot",
} as const;

export const KLING_EFFECT_CATEGORIES: Array<{
  id: KlingEffectCategory | "all";
  labelVi: string;
  labelEn: string;
}> = [
  { id: "all", labelVi: "Tất cả mẫu", labelEn: "All Templates" },
  { id: "ecommerce_fashion", labelVi: "Thời trang & Thương mại", labelEn: "Fashion & E-Commerce" },
  { id: "shot_transition", labelVi: "Chuyển cảnh & Góc máy", labelEn: "Shot & Transitions" },
  { id: "style_lab", labelVi: "Style Lab & Nghệ thuật", labelEn: "Style Lab" },
  { id: "couple_gift", labelVi: "Tương tác Đôi & Quà tặng", labelEn: "Duo & AI Gift" },
  { id: "ai_dance", labelVi: "Vũ đạo AI Dance", labelEn: "AI Dance" },
  { id: "morph_fantasy", labelVi: "Biến hình & Giả tưởng", labelEn: "Morph & Fantasy" },
  { id: "sports_action", labelVi: "Thể thao & Hành động", labelEn: "Sports & Action" },
  { id: "quirk_viral", labelVi: "Viral & Sáng tạo", labelEn: "Viral & Quirk Lab" },
  { id: "festival", labelVi: "Lễ hội & Sự kiện", labelEn: "Festival & Events" },
  { id: "pet", labelVi: "Thú cưng", labelEn: "Pets" },
];

export const KLING_EFFECT_TEMPLATES: KlingEffectTemplate[] = [
  {
    "scene": "barbie_transform",
    "title": "Barbie Transform",
    "category": "ecommerce_fashion",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/barbie_transform.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp",
    "badge": "NEW"
  },
  {
    "scene": "bottle_transform",
    "title": "Bottle Transform",
    "category": "ecommerce_fashion",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/bottle_transform.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp",
    "badge": "NEW"
  },
  {
    "scene": "hair_dressup",
    "title": "Hair Dressup",
    "category": "ecommerce_fashion",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/hair_dressup.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp",
    "badge": "NEW"
  },
  {
    "scene": "makeup_style",
    "title": "Makeup Style",
    "category": "ecommerce_fashion",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/makeup_style.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp",
    "badge": "NEW"
  },
  {
    "scene": "box_of_joy",
    "title": "Box Of Joy",
    "category": "ecommerce_fashion",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/box_of_joy.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "daily_ootd",
    "title": "Daily OOTD",
    "category": "ecommerce_fashion",
    "inputType": "dual",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/daily_oot.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "flash_drive",
    "title": "Flash Drive",
    "category": "ecommerce_fashion",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/flash_drive-cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "french_elegance",
    "title": "French Elegance",
    "category": "ecommerce_fashion",
    "inputType": "dual",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/french_elegance.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "glamour_photo_shoot",
    "title": "Glamour Photo Shoot",
    "category": "ecommerce_fashion",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/glamour_photo_shoot.jpeg?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "minimalist_light",
    "title": "Minimalist Light",
    "category": "ecommerce_fashion",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/minimalist_light_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "palm_sized_figure_pro",
    "title": "Palm Sized Figure Pro",
    "category": "ecommerce_fashion",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/palm_sized_figure_pro.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "phantom_jewel",
    "title": "Phantom Jewel",
    "category": "ecommerce_fashion",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/phantom_jewel.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "studio_look",
    "title": "Studio Look",
    "category": "ecommerce_fashion",
    "inputType": "dual",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/studio_look.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "switch_to_silk",
    "title": "Switch To Silk",
    "category": "ecommerce_fashion",
    "inputType": "dual",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/switch_to_silk_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "whirling_beverage",
    "title": "Whirling Beverage",
    "category": "ecommerce_fashion",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/whirling_beverage.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "whirling_beverage_9_16",
    "title": "Whirling Beverage 9:16",
    "category": "ecommerce_fashion",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/whirling_beverage_9_16.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "day_to_night",
    "title": "Day To Night",
    "category": "shot_transition",
    "inputType": "single",
    "coverUrl": "https://d21-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_pic_compress/day_to_night.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp",
    "badge": "NEW"
  },
  {
    "scene": "bullet_time_360",
    "title": "Bullet Time 360",
    "category": "shot_transition",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/bullet_time_360.jpg?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "bullet_time_lite",
    "title": "Bullet Time Pro",
    "category": "shot_transition",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover_update/bullet_time_lite.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "countdown_teleport",
    "title": "Countdown Teleport",
    "category": "shot_transition",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/countdown_teleport.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "finger_swipe",
    "title": "Finger Swipe",
    "category": "shot_transition",
    "inputType": "dual",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/finger_swipe.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "landmark_reveal",
    "title": "Landmark Reveal",
    "category": "shot_transition",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/landmark_reveal.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "skyfall",
    "title": "Skyfall",
    "category": "shot_transition",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/skyfall.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "smooth_transition",
    "title": "Smooth Transition",
    "category": "shot_transition",
    "inputType": "dual",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/smooth_transition.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "spielberg_transition",
    "title": "Spielberg Transition",
    "category": "shot_transition",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/spielberg_transition.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "zoom_out",
    "title": "Zoom Out",
    "category": "shot_transition",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/zoom_out.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "3d_cartoon_2",
    "title": "3D Cartoon",
    "category": "style_lab",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/3d_cartoon_2-cover.jpeg?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp",
    "badge": "NEW"
  },
  {
    "scene": "advent_of_flora",
    "title": "Advent of Flora",
    "category": "style_lab",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/advent_of_flora.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "black_wings",
    "title": "Black Wing",
    "category": "style_lab",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover_update/black_wings.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "color_mixing",
    "title": "Color Mixing",
    "category": "style_lab",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/color_mixing.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "golden_wing",
    "title": "Golden Wing",
    "category": "style_lab",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover_update/golden_wing.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "luminous_elf",
    "title": "Luminous Elf",
    "category": "style_lab",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover_update/luminous_elf.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "perler_beads",
    "title": "Perler Beads",
    "category": "style_lab",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/perler_beads.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "pink_pink_wings",
    "title": "Pink Wing",
    "category": "style_lab",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover_update/pink_pink_wings.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "pure_white_wings",
    "title": "Pure White Wing",
    "category": "style_lab",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover_update/pure_white_wings.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "spring_bloom",
    "title": "Spring Bloom",
    "category": "style_lab",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/spring_bloom.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "winter_charm",
    "title": "Winter Charm",
    "category": "style_lab",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/winter_charm_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "woodland_elf",
    "title": "Woodland Elf",
    "category": "style_lab",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover_update/woodland_elf.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "love_theme_song",
    "title": "Love Theme Song",
    "category": "couple_gift",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/love_theme_song.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp",
    "badge": "HOT"
  },
  {
    "scene": "bouquet_drop",
    "title": "Bouquet Drop",
    "category": "couple_gift",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/bouquet_drop.jpeg?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "eternal_kiss",
    "title": "Eternal Kiss",
    "category": "couple_gift",
    "inputType": "dual",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/eternal_kiss.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "heart_gesture_dance",
    "title": "Heart Gesture Dance",
    "category": "couple_gift",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/heart_gesture_dance.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "heart_gesture_pro",
    "title": "Heart Gesture Pro",
    "category": "couple_gift",
    "inputType": "dual",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/heart_gesture_pro.jpeg?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "hug_pro",
    "title": "Hug Pro",
    "category": "couple_gift",
    "inputType": "dual",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/hug_pro.jpeg?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "kiss_pro",
    "title": "Kiss Pro",
    "category": "couple_gift",
    "inputType": "dual",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/kiss_pro.jpeg?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "send_my_love",
    "title": "Send My Love!",
    "category": "couple_gift",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/send_my_love_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "snow_night_kiss",
    "title": "Snow Night Kiss",
    "category": "couple_gift",
    "inputType": "dual",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/snow_night_kiss.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "surprise_bouquet",
    "title": "Surprise Bouquet",
    "category": "couple_gift",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/surprise_bouquet.jpeg?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "thumbs_up_pro",
    "title": "Thumbs Up Pro",
    "category": "couple_gift",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/thumbs_up_pro.jpeg?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "tiger_hug_pro",
    "title": "Tiger Hug Pro",
    "category": "couple_gift",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/tiger_hug_pro.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "pet_dance",
    "title": "Pet Dance",
    "category": "ai_dance",
    "inputType": "single",
    "coverUrl": "https://d21-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_pic_compress/pet_dance.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp",
    "badge": "NEW"
  },
  {
    "scene": "african_sway",
    "title": "African Sway",
    "category": "ai_dance",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/african_sway_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "arg_hot_dance",
    "title": "Arg Hot Dance",
    "category": "ai_dance",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/arg_hot_dance_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "bloodline_dance",
    "title": "Bloodline Dance",
    "category": "ai_dance",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/bloodline_dance.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "bouncy_dance",
    "title": "Bouncy Dance",
    "category": "ai_dance",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/bouncy_dance.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "bra_hot_dance",
    "title": "Bra Hot Dance",
    "category": "ai_dance",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/bra_hot_dance_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "chanel_dance",
    "title": "Chanel Dance",
    "category": "ai_dance",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/chanel_dance.jpeg?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "cute_dance",
    "title": "Cute Dance",
    "category": "ai_dance",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/cute_dance.jpeg?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "dance_with_dragon",
    "title": "Dance With Dragon",
    "category": "ai_dance",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/dance_with_dragon_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "daoma_dance",
    "title": "Daoma Dance",
    "category": "ai_dance",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/daoma_dance.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "drunk_dance",
    "title": "Drunk Dance",
    "category": "ai_dance",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/drunk_dance.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "drunk_dance_pet",
    "title": "Drunk Dance Pet",
    "category": "ai_dance",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/drunk_dance_pet.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "football_dance",
    "title": "Football Dance",
    "category": "ai_dance",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/football_dance.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "football_dance_2",
    "title": "Football Dance 2",
    "category": "ai_dance",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/football_dance_2_cover_new.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "fra_hot_dance",
    "title": "Fra Hot Dance",
    "category": "ai_dance",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/fra_hot_dance_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "ghost_step_dance",
    "title": "Ghost Step Dance",
    "category": "ai_dance",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/ghost_step_dance.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "good_luck_dance",
    "title": "Good Luck Dance",
    "category": "ai_dance",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/good_luck_dance.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "hot_feet_dance",
    "title": "Hot Feet Dance",
    "category": "ai_dance",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/hot_feet_dance.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "jealousy_sway",
    "title": "Jealousy Sway",
    "category": "ai_dance",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/jealousy_sway_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "laicai_dance",
    "title": "Laicai Dance",
    "category": "ai_dance",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/laicai_dance.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "lion_dance",
    "title": "Lion Dance",
    "category": "ai_dance",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/lion_dance.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "lion_dance_pet",
    "title": "Lion Dance Pet",
    "category": "ai_dance",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/lion_dance_pet.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "motorcycle_dance",
    "title": "Motorcycle Dance",
    "category": "ai_dance",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/motorcycle_dance.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "overdrive",
    "title": "OverDrive",
    "category": "ai_dance",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/overdrive.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "pigeon_dance",
    "title": "Pigeon Dance",
    "category": "ai_dance",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/pigeon_dance.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "poping",
    "title": "Poping",
    "category": "ai_dance",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/poping.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "pumpitup_dance",
    "title": "Pumpitup Dance",
    "category": "ai_dance",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/pumpitup_dance.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "samba_fever",
    "title": "Samba Fever",
    "category": "ai_dance",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/samba_fever_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "sassy_shake",
    "title": "Sassy Shake",
    "category": "ai_dance",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/sassy_shake_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "sedan_chair_dance",
    "title": "Sedan Chair Dance",
    "category": "ai_dance",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/sedan_chair_dance_2.jpeg?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "shrug_dance",
    "title": "Shrug Dance",
    "category": "ai_dance",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/shrug_dance_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "smooth_sailing_dance",
    "title": "Smooth Sailing Dance",
    "category": "ai_dance",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/smooth_sailing_dance.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "subject_3_dance",
    "title": "Subject 3 Dance",
    "category": "ai_dance",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/subject_3_dance.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "swag_dance",
    "title": "Swag Dance",
    "category": "ai_dance",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/swag_dance.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "the_hip_sway",
    "title": "The Hip Sway",
    "category": "ai_dance",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/the_hip_sway._cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "twist_shake",
    "title": "Twist Shake",
    "category": "ai_dance",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/twist_shake_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "yangge_dance",
    "title": "Yangge Dance",
    "category": "ai_dance",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/yangge_dance.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "guardian_spirit",
    "title": "Guardian Spirit",
    "category": "morph_fantasy",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover_update/guardian_spirit.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp",
    "badge": "NEW"
  },
  {
    "scene": "throne_of_king",
    "title": "Throne of King",
    "category": "morph_fantasy",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover_update/throne_of_king.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp",
    "badge": "NEW"
  },
  {
    "scene": "cute_pumpkin_transform",
    "title": "Cute Pumpkin Transform",
    "category": "morph_fantasy",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover_update/cute_pumpkin_transform.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "demon_transform",
    "title": "Demon Transform",
    "category": "morph_fantasy",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover_update/demon_transform.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "fight_pro",
    "title": "Fight Pro",
    "category": "morph_fantasy",
    "inputType": "dual",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/fight_pro.jpeg?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "fortune_god_transform",
    "title": "Fortune God Transform",
    "category": "morph_fantasy",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/fortune_god_transform.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "maestro_of_magic",
    "title": "Maestro Of Magic",
    "category": "morph_fantasy",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/maestro_of_magic_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "mummy_transform",
    "title": "Mummy Transform",
    "category": "morph_fantasy",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover_update/mummy_transform.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "nezha",
    "title": "Nezha",
    "category": "morph_fantasy",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/nezha.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "pumpkin_head_transform",
    "title": "Pumpkin Head Transform",
    "category": "morph_fantasy",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover_update/pumpkin_head_transform.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "return_of_the_king",
    "title": "Return Of The King",
    "category": "morph_fantasy",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/return_of_the_king_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "sovereign_scepter",
    "title": "Sovereign Scepter",
    "category": "morph_fantasy",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/sovereign_scepter_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "sparkler_wand",
    "title": "Sparkler Wand",
    "category": "morph_fantasy",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/sparkler_wand_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "vampire_transform",
    "title": "Vampire Transform",
    "category": "morph_fantasy",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover_update/vampire_transform.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "venomous_spider",
    "title": "Venomous Spider",
    "category": "morph_fantasy",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover_update/venomous_spider.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "witch_transform",
    "title": "Witch Transform",
    "category": "morph_fantasy",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover_update/witch_transform.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "zombie_transform",
    "title": "Zombie Transform",
    "category": "morph_fantasy",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover_update/zombie_transform.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "f1_live",
    "title": "F1 Live",
    "category": "sports_action",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/f1_live-cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp",
    "badge": "HOT"
  },
  {
    "scene": "korean_baseball",
    "title": "Korean Baseball",
    "category": "sports_action",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/korean_baseball-cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp",
    "badge": "HOT"
  },
  {
    "scene": "korean_baseball_9_16",
    "title": "Korean Baseball 9:16",
    "category": "sports_action",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/korean_baseball_9_16.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp",
    "badge": "HOT"
  },
  {
    "scene": "tennis_trend",
    "title": "Tennis Trend",
    "category": "sports_action",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/tennis_trend-cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp",
    "badge": "HOT"
  },
  {
    "scene": "tennis_trend_9_16",
    "title": "Tennis Trend 9:16",
    "category": "sports_action",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/tennis_trend_9_16.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp",
    "badge": "HOT"
  },
  {
    "scene": "running_man",
    "title": "Running Man",
    "category": "sports_action",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/running_man-cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp",
    "badge": "NEW"
  },
  {
    "scene": "skateskate",
    "title": "Skate Skate",
    "category": "sports_action",
    "inputType": "single",
    "coverUrl": "https://d21-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_pic_compress/skateskate.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp",
    "badge": "NEW"
  },
  {
    "scene": "surfsurf",
    "title": "Surf Surf",
    "category": "sports_action",
    "inputType": "single",
    "coverUrl": "https://d21-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_pic_compress/surfsurf.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp",
    "badge": "NEW"
  },
  {
    "scene": "wave_rider",
    "title": "Wave Rider",
    "category": "sports_action",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/wave_rider.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp",
    "badge": "NEW"
  },
  {
    "scene": "air_dunk",
    "title": "Air Dunk",
    "category": "sports_action",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/air_dunk.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "arg_goal",
    "title": "Arg Goal",
    "category": "sports_action",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/arg_goal_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "beast_striker",
    "title": "Beast Striker",
    "category": "sports_action",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/beast_striker_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "bicycle_kick",
    "title": "Bicycle Kick",
    "category": "sports_action",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/bicycle_kick_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "bra_goal",
    "title": "Bra Goal",
    "category": "sports_action",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/bra_goal.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "football_live",
    "title": "Football Live",
    "category": "sports_action",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/football_live.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "football_live_9_16",
    "title": "Football Live 9:16",
    "category": "sports_action",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/football_live_9_16-cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "martial_arts",
    "title": "Martial Arts",
    "category": "sports_action",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/martial_arts.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "pet_skateboard",
    "title": "Pet Skateboard",
    "category": "sports_action",
    "inputType": "dual",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/pet_skateboard.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "por_goal",
    "title": "Por Goal",
    "category": "sports_action",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/por_goal_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "red_card_sent_off",
    "title": "Red Card Sent Off",
    "category": "sports_action",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/red_card_sent_off.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "running",
    "title": "Running",
    "category": "sports_action",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/running.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "snowboarding",
    "title": "Snowboarding",
    "category": "sports_action",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover_update/snowboarding.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "soccer_star",
    "title": "Soccer Star",
    "category": "sports_action",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_video/soccer_star.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "the_exercise",
    "title": "The Exercise",
    "category": "sports_action",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/the_exercise._cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "the_high_kick",
    "title": "The High Kick",
    "category": "sports_action",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/the_high_kick_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "victory_slide",
    "title": "Victory Slide",
    "category": "sports_action",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/victory_slide_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "blow_blaze",
    "title": "Blow Blaze",
    "category": "quirk_viral",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/blow_blaze_1.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp",
    "badge": "NEW"
  },
  {
    "scene": "food_splash",
    "title": "Food Splash",
    "category": "quirk_viral",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/food_splash_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp",
    "badge": "NEW"
  },
  {
    "scene": "sunbathing",
    "title": "Sunbathing",
    "category": "quirk_viral",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/sunbathing.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp",
    "badge": "NEW"
  },
  {
    "scene": "swing_swing",
    "title": "Swing Swing",
    "category": "quirk_viral",
    "inputType": "single",
    "coverUrl": "https://d21-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_pic_compress/swing_swing.jpeg?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp",
    "badge": "NEW"
  },
  {
    "scene": "window_down_blow",
    "title": "Window Down Blow",
    "category": "quirk_viral",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/window_down_blow.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp",
    "badge": "NEW"
  },
  {
    "scene": "building_sweater",
    "title": "Building Sweater",
    "category": "quirk_viral",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover_update/building_sweater.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "chinese_trend",
    "title": "Chinese Trend",
    "category": "quirk_viral",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/chinese_trend.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "city_to_village",
    "title": "City To Village",
    "category": "quirk_viral",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/city_to_village.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "coronation_of_frost",
    "title": "Coronation of Frost",
    "category": "quirk_viral",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover_update/coronation_of_frost.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "dirt_rush",
    "title": "Dirt Rush",
    "category": "quirk_viral",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/dirt_rush_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "disco_paws",
    "title": "Disco Paws",
    "category": "quirk_viral",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/disco_paws_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "dollar_rain_pro",
    "title": "Dollar Rain Pro",
    "category": "quirk_viral",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/dollar_rain_pro.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "expression_challenge",
    "title": "Expression Challenge",
    "category": "quirk_viral",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/expression_challenge.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "flash_ride",
    "title": "Flash Ride",
    "category": "quirk_viral",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/flash_ride_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "funky_martian",
    "title": "Funky Martian",
    "category": "quirk_viral",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/funky_martian_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "get_rich_quick",
    "title": "Get Rich Quick",
    "category": "quirk_viral",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/get_rich_quick_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "good_luck_spirit",
    "title": "Good Luck Spirit",
    "category": "quirk_viral",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/good_luck_spirit_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "horse_mask",
    "title": "Horse Mask",
    "category": "quirk_viral",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/horse_mask.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "idol_live",
    "title": "Idol Live",
    "category": "quirk_viral",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/idol_live_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "j_var_live",
    "title": "Japanese Variety Live",
    "category": "quirk_viral",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/j_var_live_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "knock_at_a_door_revenge",
    "title": "Knock At A Door Revenge",
    "category": "quirk_viral",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/knock_at_a_door_revenge.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "magic_match_tree",
    "title": "Magic Match Tree",
    "category": "quirk_viral",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/magic_match_tree.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "magic_world_vlog",
    "title": "Magic World Vlog",
    "category": "quirk_viral",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/magic_world_vlog.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "magic_world_vlog_9_16",
    "title": "Magic World Vlog 9:16",
    "category": "quirk_viral",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/magic_world_vlog_9_16.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "make_it_rain",
    "title": "Make It Rain",
    "category": "quirk_viral",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/make_it_rain_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "prank_box",
    "title": "Prank Box",
    "category": "quirk_viral",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/prank_box.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "raid_check",
    "title": "Raid Check",
    "category": "quirk_viral",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/raid_check.jpeg?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "ring_in_new",
    "title": "Ring In New",
    "category": "quirk_viral",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/ring_in_new.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "scarlet_and_snow",
    "title": "Scarlet And Snow",
    "category": "quirk_viral",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover_update/scarlet_and_snow.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "shooting_star",
    "title": "Shooting Star",
    "category": "quirk_viral",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/shooting_star_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "shush_my_dreams",
    "title": "Shush! My Dreams",
    "category": "quirk_viral",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/shush_my_dreams.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "spark_in_the_snow",
    "title": "Spark In The Snow",
    "category": "quirk_viral",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover_update/spark_in_the_snow.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "swish_swish",
    "title": "Swish Swish",
    "category": "quirk_viral",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover_update/swish_swish.jpeg?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "tiny_beast_printer",
    "title": "Tiny Beast Printer",
    "category": "quirk_viral",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/tiny_beast_printer-cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "toss_run",
    "title": "Toss & Run",
    "category": "quirk_viral",
    "inputType": "dual",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/toss_run_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "wealth_drive",
    "title": "Wealth Drive",
    "category": "quirk_viral",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/wealth_drive_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "birthday_board",
    "title": "Birthday Board",
    "category": "festival",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/birthday_board.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp",
    "badge": "NEW"
  },
  {
    "scene": "birthday_dress_up",
    "title": "Birthday Dress Up",
    "category": "festival",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/birthday_dress_up.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp",
    "badge": "NEW"
  },
  {
    "scene": "champagne_birthday",
    "title": "Champagne Birthday",
    "category": "festival",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/champagne_birthday_1.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp",
    "badge": "NEW"
  },
  {
    "scene": "summer_fireworks",
    "title": "Summer Fireworks",
    "category": "festival",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/summer_fireworks.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp",
    "badge": "NEW"
  },
  {
    "scene": "birthday_star",
    "title": "Birthday Star",
    "category": "festival",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover_update/birthday_star.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "happy_birthday",
    "title": "Cake Delivery",
    "category": "festival",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/happy_birthday.jpeg?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "cheers_2026",
    "title": "Cheers 2026",
    "category": "festival",
    "inputType": "dual",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/cheers_2026.jpeg?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "christmas_photo_shoot",
    "title": "Christmas Photo Shoot",
    "category": "festival",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover_update/christmas_photo_shoot.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "crystal_horse",
    "title": "Crystal Horse",
    "category": "festival",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/crystal_horse.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "santa_random_surprise",
    "title": "Elf's Playful Spell",
    "category": "festival",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/santa_random_surprise.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "first_toast_of_the_year",
    "title": "First Toast Of The Year",
    "category": "festival",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/first_toast_of_the_year.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "fortune_in_motion",
    "title": "Fortune In Motion",
    "category": "festival",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/fortune_in_motion.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "fortune_knocks_cartoon",
    "title": "Fortune Knocks Cartoon",
    "category": "festival",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/fortune_knocks_cartoon.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "golden_horse_fortune",
    "title": "Golden Horse Fortune",
    "category": "festival",
    "inputType": "single"
  },
  {
    "scene": "great_success",
    "title": "Great Success",
    "category": "festival",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/great_success.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "halloween_escape",
    "title": "Halloween Escape",
    "category": "festival",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover_update/halloween_escape.jpeg?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "horse_year_firework",
    "title": "Horse Year Firework",
    "category": "festival",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/horse_year_firework.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "instant_christmas",
    "title": "Instant Christmas",
    "category": "festival",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover_update/instant_christmas.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "jumping_ginger_joy",
    "title": "Jumping Ginger Joy",
    "category": "festival",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover_update/jumping_ginger_joy.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "lantern_festival_cuju",
    "title": "Lantern Festival Cuju",
    "category": "festival",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/lantern_festival_cuju.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "lantern_glow",
    "title": "Lantern Glow",
    "category": "festival",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/lantern_glow.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "lucky_horse_year",
    "title": "Lucky Horse Year",
    "category": "festival",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/lucky_horse_year.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "lucky_money_come",
    "title": "Lucky Money Come",
    "category": "festival",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/lucky_money_come.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "lucky_red_packet",
    "title": "Lucky Red Packet",
    "category": "festival",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/lucky_red_packet.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "lucky_veggie",
    "title": "Lucky Veggie",
    "category": "festival",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/lucky_veggie_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "my_santa_pic",
    "title": "My Santa Pic",
    "category": "festival",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/my_santa_pic.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "new_year_feast",
    "title": "New Year Feast",
    "category": "festival",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/new_year_feast.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "new_year_greeting",
    "title": "New Year Greeting",
    "category": "festival",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/new_year_greeting.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "ornament_crash",
    "title": "Ornament Crash",
    "category": "festival",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover_update/ornament_crash.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "prosperity",
    "title": "Prosperity",
    "category": "festival",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/prosperity.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "red_packet_box",
    "title": "Red Packet Unboxing",
    "category": "festival",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/red_packet_box.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "santa_express",
    "title": "Santa Express",
    "category": "festival",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover_update/santa_express.jpeg?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "santa_gift",
    "title": "Santa Gift",
    "category": "festival",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover_update/santa_gift.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "snowglobe",
    "title": "Snowglobe",
    "category": "festival",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover_update/snowglobe.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "steampunk_christmas",
    "title": "Steampunk Christmas",
    "category": "festival",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover_update/steampunk_christmas.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "tangyuan_to_animal",
    "title": "Tangyuan To Animal",
    "category": "festival",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/tangyuan_to_animal.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "unique_firework",
    "title": "Unique Firework",
    "category": "festival",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/unique_firework.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "unique_spring_couplets",
    "title": "Unique Spring Couplets",
    "category": "festival",
    "inputType": "single"
  },
  {
    "scene": "critter_paste",
    "title": "Critter Paste",
    "category": "pet",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/critter_paste_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp",
    "badge": "NEW"
  },
  {
    "scene": "furry_birthday",
    "title": "Furry Birthday",
    "category": "pet",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/furry_birthday.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp",
    "badge": "NEW"
  },
  {
    "scene": "giant_pet_hug",
    "title": "Giant Pet Hug",
    "category": "pet",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/giant_pet_hug.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp",
    "badge": "NEW"
  },
  {
    "scene": "net_the_fish",
    "title": "Net Fish",
    "category": "pet",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/net_the_fish.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp",
    "badge": "NEW"
  },
  {
    "scene": "paw_headbang",
    "title": "Paw Headbang",
    "category": "pet",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/paw_headbang_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp",
    "badge": "NEW"
  },
  {
    "scene": "pet_crash_earth",
    "title": "Pet Crash Earth",
    "category": "pet",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/pet_crash_earth.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp",
    "badge": "NEW"
  },
  {
    "scene": "pet_moto_rider",
    "title": "Pet Moto Rider",
    "category": "pet",
    "inputType": "single",
    "coverUrl": "https://d21-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_pic_compress/pet_moto_rider.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp",
    "badge": "NEW"
  },
  {
    "scene": "pet_press_conference",
    "title": "Pet Press Conference",
    "category": "pet",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/pet_press_conference1.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp",
    "badge": "NEW"
  },
  {
    "scene": "pet_roll_window",
    "title": "Pet Roll Window",
    "category": "pet",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/pet_roll_window.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp",
    "badge": "NEW"
  },
  {
    "scene": "pet_train",
    "title": "Pet Train",
    "category": "pet",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/pet_train.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp",
    "badge": "NEW"
  },
  {
    "scene": "pet_working_daily",
    "title": "Pet Working Daily",
    "category": "pet",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/pet_working_daily.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp",
    "badge": "NEW"
  },
  {
    "scene": "wiggle_faces_pets",
    "title": "Wiggle Faces",
    "category": "pet",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/wiggle_faces_pets.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp",
    "badge": "NEW"
  },
  {
    "scene": "chubby_fish",
    "title": "Chubby Fish",
    "category": "pet",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/chubby_fish_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "dj_pet",
    "title": "DJ Pet",
    "category": "pet",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/dj_pet_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "dumpling_making_pet",
    "title": "Dumpling Making Pet",
    "category": "pet",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/dumpling_making_pet.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "fish_making_pet",
    "title": "Fish Making Pet",
    "category": "pet",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/fish_making_pet.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "magic_carpet_ride",
    "title": "Magic Carpet Ride",
    "category": "pet",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/magic_carpet_ride_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "martial_meow",
    "title": "Martial Meow",
    "category": "pet",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/martial_meow_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "pet_bee_pro",
    "title": "Pet Bee Pro",
    "category": "pet",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/pet_bee_pro.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "pet_burst",
    "title": "Pet Burst",
    "category": "pet",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/pet_burst_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "pet_diving",
    "title": "Pet Diving",
    "category": "pet",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/pet_diving_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "pet_fitness",
    "title": "Pet Fitness",
    "category": "pet",
    "inputType": "single",
    "coverUrl": "https://s15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/pet_fitness_cover.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "pet_lion_pro",
    "title": "Pet Lion Pro",
    "category": "pet",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/pet_lion_pro.jpeg?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  },
  {
    "scene": "pet_red_packet",
    "title": "Pet Red Packet",
    "category": "pet",
    "inputType": "single",
    "coverUrl": "https://v15-kling.klingai.com/kos/s101/nlav112372/kling-op/effects_cover/pet_red_packet.png?x-oss-process=image/resize,w_240,h_240,m_mfit/format,webp"
  }
];

function enrichEffectTemplate(t: KlingEffectTemplate): EnrichedKlingEffectTemplate {
  const isDeprecated = Boolean(t.deprecated) || DEPRECATED_EFFECT_SCENES.has(t.scene);
  const verificationStatus: KlingEffectVerificationStatus = isDeprecated
    ? "deprecated"
    : SHOWCASE_UNVERIFIED_EFFECT_SCENES.has(t.scene)
      ? "showcase_unverified"
      : "schema_verified";
  return {
    ...t,
    deprecated: isDeprecated,
    verificationStatus,
    isActive: !isDeprecated,
  };
}

export const ENRICHED_KLING_EFFECT_TEMPLATES: EnrichedKlingEffectTemplate[] =
  KLING_EFFECT_TEMPLATES.map(enrichEffectTemplate);

const EFFECT_MAP = new Map<string, EnrichedKlingEffectTemplate>(
  ENRICHED_KLING_EFFECT_TEMPLATES.map((t) => [t.scene, t])
);

export function getKlingEffectTemplate(
  scene: string
): EnrichedKlingEffectTemplate | undefined {
  return EFFECT_MAP.get(scene.trim());
}

export function listActiveKlingEffectTemplates(options?: {
  includeShowcaseUnverified?: boolean;
}): EnrichedKlingEffectTemplate[] {
  const includeUnverified = options?.includeShowcaseUnverified ?? true;
  return ENRICHED_KLING_EFFECT_TEMPLATES.filter((t) => {
    if (!t.isActive) return false;
    if (!includeUnverified && t.verificationStatus !== "schema_verified") {
      return false;
    }
    return true;
  });
}

export function getKlingEffectsCatalogStats() {
  const active = ENRICHED_KLING_EFFECT_TEMPLATES.filter((t) => t.isActive);
  const schemaVerified = active.filter(
    (t) => t.verificationStatus === "schema_verified"
  );
  const showcaseUnverified = active.filter(
    (t) => t.verificationStatus === "showcase_unverified"
  );
  const singleCount = active.filter((t) => t.inputType === "single").length;
  const dualCount = active.filter((t) => t.inputType === "dual").length;
  const schemaSingleCount = schemaVerified.filter(
    (t) => t.inputType === "single"
  ).length;
  const schemaDualCount = schemaVerified.filter(
    (t) => t.inputType === "dual"
  ).length;

  return {
    ...KLING_EFFECTS_CATALOG_PROVENANCE,
    totalCatalogEntries: ENRICHED_KLING_EFFECT_TEMPLATES.length,
    activeCount: active.length,
    schemaVerifiedCount: schemaVerified.length,
    showcaseUnverifiedCount: showcaseUnverified.length,
    deprecatedCount: ENRICHED_KLING_EFFECT_TEMPLATES.length - active.length,
    singleCount,
    dualCount,
    schemaSingleCount,
    schemaDualCount,
  };
}
