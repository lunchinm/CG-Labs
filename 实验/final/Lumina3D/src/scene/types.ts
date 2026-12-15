import { GeometryKind } from '../geometry';
import { Vec3 } from '../geometry/math';

export type MaterialType = 'diffuse' | 'metal' | 'glass' | 'emissive' | 'planet';
export type TextureMode = 'none' | 'checker' | 'marble' | 'wood' | 'stone';
export type SceneMode = 'gallery' | 'sea' | 'solar' | 'sculpture';
export type RenderStyle = 'realistic' | 'pixel' | 'toon' | 'oil' | 'ink';

export interface OrbitSpec {
  radius: number;
  speed: number; // deg/s
  phase: number; // deg
  yOffset?: number;
  parentId?: string;
}

export interface SceneObject {
  id: string;
  name: string;
  kind: GeometryKind;
  modelingTag: string;
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
  subdivision: number;
  material: MaterialType;
  color: string;
  roughness: number;
  ior: number;
  emission: number;
  texture: TextureMode;
  bumpStrength: number;
  visible: boolean;
  locked?: boolean;
  orbit?: OrbitSpec;
  spinSpeed?: Vec3;
  seaAnchor?: 'water' | 'mountain';
}

export interface RenderParams {
  maxBounces: number;
  aperture: number;
  focusDist: number;
  fogDensity: number;
  exposure: number;
  bloom: number;
  dynamicScale: boolean;
  style: RenderStyle;
}

export interface LightParams {
  sunAzimuth: number;
  sunElevation: number;
  sunIntensity: number;
  envIntensity: number;
  areaIntensity: number;
}

export interface CameraParams {
  position: Vec3;
  target: Vec3;
  fov: number;
  projection: 'perspective' | 'orthographic';
  orthoHalfHeight: number;
}

export interface PresetDefinition {
  id: SceneMode;
  label: string;
  subtitle: string;
  camera: CameraParams;
  render: RenderParams;
  light: LightParams;
  build: () => SceneObject[];
}
