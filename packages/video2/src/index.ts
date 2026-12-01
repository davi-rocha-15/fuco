// API do pacote para Node (render-worker e testes). A composição em si entra pelo entry.ts.
export { DEFAULT_HOOK, MAX_AUDIO_MS, MAX_BENEFITS, MIN_AUDIO_MS, parseVideo2Props, showDe, video2PropsSchema } from './schema.js';
export type { Video2Input, Video2Props } from './schema.js';
export { discountPercent, formatCents } from './format.js';
export { durationInFrames, FPS, HEIGHT, LEAD_FRAMES, TAIL_FRAMES, timelineOf, WIDTH } from './timeline.js';
export const COMPOSITION_ID = 'Video2Produto';
export { parseStoryProps, STORY_COMPOSITION_ID, STORY_DURATION_FRAMES, STORY_SAFE, storyPropsSchema, storyTimeline } from './storySchema.js';
export type { StoryInput, StoryProps } from './storySchema.js';
