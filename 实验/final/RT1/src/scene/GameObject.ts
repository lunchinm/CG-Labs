export interface GameObjectData {
  id: string;
  name: string;
  type: 'sphere' | 'cube' | 'plane' | 'cylinder' | 'capsule' | 'planet' | 'ring' | 'terrain'
    | 'teapot' | 'hat' | 'torusKnot' | 'gearTrain';
  position: { x: number; y: number; z: number };
  rotation: { x: number; y: number; z: number };
  scale: { x: number; y: number; z: number };
  /** 三角形细分程度：对所有几何体生效；数值越大三角形越多，曲面更平滑 */
  subdivision: number;
  materialType: 'diffuse' | 'specular' | 'transparent' | 'emissive' | 'planet' | 'sea';
  color: string;
  visible: boolean;
  /** 公转：绕父对象（或原点）旋转，angle = phase + speed * t */
  orbit?: { radius: number; speed: number; phase: number; parentId?: string };
  /** 自转角速度（度/秒） */
  spinSpeed?: number;
  /**
   * 程序化锚点：不参与光追三角形求交，位置/缩放作为 raymarch 场景参数
   * （山与海：海面高度、5 座山峰位置/高度/半径）。预览层仅线框显示。
   */
  anchor?: boolean;
  /**
   * 预设物体锁定：由预设场景创建（太阳系 / 山与海）的内容，材质、颜色、
   * 变换、细分、名称不可修改，避免参考构图被改乱导致渲染与设计稿不符。
   */
  locked?: boolean;
}
