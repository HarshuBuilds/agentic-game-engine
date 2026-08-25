import { z } from 'zod';

export const IngestJobSchema = z.object({
  job_id: z.string().min(1),
  sessions_id: z.string().min(1),
  kind: z.enum(['image', 'video', 'document']),
  uri: z.string().min(1),
  size_bytes: z.number().int().nonnegative(),
});
export type IngestJob = z.infer<typeof IngestJobSchema>;
export type IngestKind = IngestJob['kind'];

export const UIElementSchema = z.object({
  type: z.enum(['panel', 'button', 'text']),
  x: z.number().int().nonnegative(),
  y: z.number().int().nonnegative(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  label: z.string().optional(),
});
export type UIElement = z.infer<typeof UIElementSchema>;

export interface UINode {
  element: UIElement;
  children: UINode[];
}

export interface PaletteResult {
  palette_hex: string[];
  style_tags: string[];
}

export interface BrightnessStats {
  mean_brightness: number;
  std_brightness: number;
  mean_saturation: number;
}

const EnvironmentSchema = z
  .object({
    palette_hex: z.array(z.string()).optional(),
    style_tags: z.array(z.string()).optional(),
  })
  .strict();

const CharacterSchema = z
  .object({
    name: z.string(),
    states: z.array(z.string()).optional(),
  })
  .strict();

const UIElementGDDSchema = z
  .object({
    type: z.enum(['panel', 'button', 'text']),
    x: z.number(),
    y: z.number(),
    width: z.number(),
    height: z.number(),
    label: z.string().optional(),
  })
  .strict();

const UILayoutSchema = z
  .object({
    name: z.string(),
    elements: z.array(UIElementGDDSchema),
  })
  .strict();

const PhysicsSchema = z
  .object({
    gravity: z.number(),
    jump_velocity: z.number(),
    speed: z.number(),
  })
  .strict();

const AnimationSchema = z
  .object({
    name: z.string(),
    frames: z.number().int().positive(),
  })
  .strict();

export const GDDSchema = z
  .object({
    schema: z.literal('age.gdd'),
    version: z.literal(1),
    environment: EnvironmentSchema.optional(),
    characters: z.array(CharacterSchema).optional(),
    ui_layouts: z.array(UILayoutSchema).optional(),
    physics: PhysicsSchema.optional(),
    animations: z.array(AnimationSchema).optional(),
  })
  .strict();
export type GDD = z.infer<typeof GDDSchema>;

export const DEFAULT_UNIT_HEIGHT_PX = 180;

export interface PhysicsParams {
  gravity: number;
  jump_velocity: number;
  speed: number;
  unit_height_px: number;
}

export const DEFAULT_PHYSICS: PhysicsParams = {
  gravity: 9.8,
  jump_velocity: -4,
  speed: 5,
  unit_height_px: DEFAULT_UNIT_HEIGHT_PX,
};

export interface TrackSample {
  t: number;
  x: number;
  y: number;
}

export type MotionState = 'Idle' | 'Walk' | 'Jump' | 'Fall';

export interface FSMTransition {
  from: MotionState;
  to: MotionState;
  count: number;
}

export interface FSMResult {
  states: MotionState[];
  transitions: FSMTransition[];
  initial: MotionState;
}

export interface FSMThresholds {
  speedEps: number;
  vyUp: number;
  vyDown: number;
}
