export interface RenderSettings {
  resolution: string;      // "640x480"
  maxDepth: number;
  aaSamples: number;
  energyThreshold: number;
  useBVH: boolean;
  useGPU: boolean;
  /** 渲染模式档位：0=光线投射, 1=Whitted, 2=路径追踪 */
  renderTier: number;
  lightColor: string;
  lightIntensity: number;
  ambientColor: string;
  ambientIntensity: number;
}

export function defaultSettings(): RenderSettings {
  return {
    resolution: '640x480',
    maxDepth: 8,
    aaSamples: 4,
    energyThreshold: 0.01,
    useBVH: true,
    useGPU: false,
    renderTier: 2,
    lightColor: '#ffffff',
    lightIntensity: 1.0,
    ambientColor: '#404060',
    ambientIntensity: 0.3,
  };
}
