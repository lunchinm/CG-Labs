#version 300 es
precision highp float;
precision highp int;

// JavaScript 传入实际绘图缓冲区的尺寸。gl_FragCoord 与它使用相同的像素单位。
uniform vec2 uResolution;
out vec4 fragColor;

// 排除紧贴起点的交点，并在发射次级射线时沿法线偏移，减少浮点误差导致的自相交。
const float EPS = 0.001;
// 主光线在深度 0。一层最多产生反射、折射两条子光线，含主光线的满二叉树最多 63 个节点。
const int MAX_DEPTH = 5;
const int MAX_RAYS = (1 << (MAX_DEPTH + 1)) - 1;
// 材质编号用于选择后续的光照和跟踪方式。编号 0 由求交函数用来表示未命中。
const int GLASS = 1;
const int MIRROR = 2;
const int BOARD = 3;
const int GLASS_INNER = 4;

// 世界坐标中 +Y 向上，+Z 朝向相机。玻璃外球面和内球面同心，中间是玻璃壳，球内是空气。
const vec3 GLASS_CENTER = vec3(-0.59, 1.77, 1.27);
const vec3 MIRROR_CENTER = vec3(0.69, 0.98, -0.45);
const float GLASS_RADIUS = 1.01;
const float GLASS_INNER_RADIUS = 0.955;
const float MIRROR_RADIUS = 0.91;
const float GLASS_IOR = 1.5;
// 内部反射缩放量用于减弱重影。阴影透射率单独控制地面投影的深浅。
const float GLASS_INTERNAL_REFLECTANCE_SCALE = 0.18;
const float GLASS_SHADOW_TRANSMITTANCE = 0.23;
const vec3 GLASS_TINT = vec3(0.88, 0.99, 0.99);
// 棋盘边界使用旋转后的局部 XZ 坐标。主光源控制棋盘受光，补光控制两个球的高光。
const vec2 BOARD_MIN = vec2(-2.18, -4.38);
const vec2 BOARD_MAX = vec2(6.65, 6.5);
const vec3 LIGHT_POSITION = vec3(-2.10, 8.8, -0.57);
const vec3 LIGHT_POWER = vec3(150.0, 143.0, 130.0);
const vec3 HIGHLIGHT_POSITION = vec3(-0.86, 7.5, 3.65);
const vec3 HIGHLIGHT_POWER = vec3(132.0, 125.0, 113.0);
const float HORIZONTAL_FILM_SCALE = 0.69;

// 射线上的点写作 origin + t * direction。方向为单位向量，所以 t 可直接与距离比较。
struct Ray {
    vec3 origin;
    vec3 direction;
};

// 求交结果记录沿射线的距离、表面法线和材质编号。着色时再由射线和距离恢复交点。
struct Hit {
    float distance;
    vec3 normal;
    int material;
};

// 待处理的路径包含下一条射线和此前累计的 RGB 权重。深度记录反射或折射的次数。
struct Path {
    Ray ray;
    vec3 weight;
    int depth;
};

vec2 boardCoordinates(vec2 xz) {
    // 把世界坐标旋转到棋盘局部坐标。边界检测和格子颜色使用同一坐标系，平面高度始终为 y = 0。
    float angle = radians(10.0);
    float c = cos(angle);
    float s = sin(angle);
    return mat2(c, -s, s, c) * xz;
}

bool isGlass(int material) {
    return material == GLASS || material == GLASS_INNER;
}

vec2 sphereDistances(Ray ray, vec3 center, float radius) {
    // 将射线方程代入球面方程 |origin + t * direction - center|² = radius²。
    // 单位方向使二次项系数为 1，halfB 是一次项系数的一半。
    vec3 offset = ray.origin - center;
    float halfB = dot(offset, ray.direction);
    float discriminant = halfB * halfB - dot(offset, offset) + radius * radius;
    if (discriminant < 0.0) return vec2(-1.0);

    // 两个根按从小到大排列。计算阴影时同时使用两根来量取射线穿过球体的距离。
    float root = sqrt(discriminant);
    return vec2(-halfB - root, -halfB + root);
}

float intersectSphere(Ray ray, vec3 center, float radius) {
    vec2 distances = sphereDistances(ray, center, radius);
    // 球外优先取入射交点。射线从球内出发时，较远的根对应出射交点。
    return distances.x > EPS ? distances.x : distances.y;
}

Hit intersectOpaqueScene(Ray ray, float limit) {
    // 用 limit 初始化最近距离。对于阴影射线，这个上限是到光源的距离。
    Hit hit = Hit(limit, vec3(0.0), 0);
    float mirrorDistance = intersectSphere(ray, MIRROR_CENTER, MIRROR_RADIUS);
    if (mirrorDistance > EPS && mirrorDistance < hit.distance) {
        vec3 offset = ray.origin + mirrorDistance * ray.direction - MIRROR_CENTER;
        hit = Hit(mirrorDistance, normalize(offset), MIRROR);
    }

    // 解 origin.y + t * direction.y = 0。接近平行时跳过除法，再检查交点是否落在棋盘内。
    if (abs(ray.direction.y) > EPS) {
        float boardDistance = -ray.origin.y / ray.direction.y;
        vec2 xz = boardCoordinates(ray.origin.xz + boardDistance * ray.direction.xz);
        if (boardDistance > EPS && boardDistance < hit.distance &&
            all(greaterThanEqual(xz, BOARD_MIN)) && all(lessThanEqual(xz, BOARD_MAX))) {
            // 根据射线从上方还是下方命中，选择棋盘的法线方向。
            hit = Hit(boardDistance, vec3(0.0, sign(-ray.direction.y), 0.0), BOARD);
        }
    }
    return hit;
}

Hit intersectScene(Ray ray, float limit) {
    // 相机、反射和折射射线都需要看见玻璃两侧的界面，再和不透明表面的命中距离比较。
    Hit hit = intersectOpaqueScene(ray, limit);
    float glassDistance = intersectSphere(ray, GLASS_CENTER, GLASS_RADIUS);
    if (glassDistance > EPS && glassDistance < hit.distance) {
        vec3 offset = ray.origin + glassDistance * ray.direction - GLASS_CENTER;
        hit = Hit(glassDistance, normalize(offset), GLASS);
    }

    float innerDistance = intersectSphere(ray, GLASS_CENTER, GLASS_INNER_RADIUS);
    if (innerDistance > EPS && innerDistance < hit.distance) {
        // 内表面的法线从玻璃指向球内的空气。
        vec3 offset = ray.origin + innerDistance * ray.direction - GLASS_CENTER;
        hit = Hit(innerDistance, -normalize(offset), GLASS_INNER);
    }
    return hit;
}

float fresnel(float cosine, float incidentIor, float transmittedIor) {
    // Schlick 近似先求法向入射的反射率，再随入射角变大逐渐提高反射比例。
    float ratio = (incidentIor - transmittedIor) / (incidentIor + transmittedIor);
    float normalReflectance = ratio * ratio;
    return normalReflectance + (1.0 - normalReflectance) * pow(1.0 - cosine, 5.0);
}

vec3 shadowTransmission(vec3 point, vec3 normal, vec3 lightPosition) {
    // 只检测偏移后的着色点到光源之间的有限线段。不透明物体会截断直射光。
    vec3 origin = point + normal * (2.0 * EPS);
    vec3 toLight = lightPosition - origin;
    float lightDistance = length(toLight);
    Ray shadowRay = Ray(origin, toLight / lightDistance);
    if (intersectOpaqueScene(shadowRay, lightDistance).material != 0) return vec3(0.0);

    // 将外球面的两个交点裁切到阴影线段上。相减得到线段穿过外球体的长度。
    vec2 distances = sphereDistances(shadowRay, GLASS_CENTER, GLASS_RADIUS);
    float chord = max(min(distances.y, lightDistance) - max(distances.x, 0.0), 0.0);
    // 弦长除以直径得到覆盖程度。短弦保留直射光，较长的弦在一段窄区间内过渡到较暗的中心。
    // 只用外球面估算折射使直射光偏离的效果，避免在内球面轮廓处再出现一圈阴影。
    float chordFraction = chord / (2.0 * GLASS_RADIUS);
    float attenuation = smoothstep(0.80, 0.87, chordFraction);
    vec3 centerTransmission = GLASS_TINT * GLASS_SHADOW_TRANSMITTANCE;
    return mix(vec3(1.0), centerTransmission, attenuation);
}

vec3 sky(vec3 direction) {
    // 没有命中场景的射线按仰角采样天空。主光线和反射光线共用这个背景函数。
    vec3 horizon = vec3(0.012, 0.33, 0.52);
    vec3 zenith = vec3(0.013, 0.20, 0.40);
    return mix(horizon, zenith, smoothstep(-0.18, 0.56, direction.y));
}

vec3 checkerColor(vec3 point) {
    // 每格边长 0.50。两个格子索引之和的奇偶性决定红色或黄色，反射与折射也会采到相同图案。
    vec2 tile = floor(boardCoordinates(point.xz) / 0.50);
    return mix(vec3(0.38, 0.025, 0.031), vec3(0.55, 0.57, 0.27), mod(tile.x + tile.y, 2.0));
}

vec3 directLighting(Hit hit, Ray ray, vec3 point, vec3 normal, vec3 albedo) {
    // 点光源强度随距离平方衰减。Lambert 漫反射还需乘以光线方向与法线夹角的余弦。
    // 正面接收直射光，并用 RGB 透射率考虑遮挡和玻璃的轻微染色。
    vec3 toLight = LIGHT_POSITION - point;
    float distanceSquared = dot(toLight, toLight);
    vec3 lightDirection = toLight * inversesqrt(distanceSquared);
    float incidence = dot(normal, lightDirection);
    vec3 radiance = vec3(0.0);
    if (incidence > 0.0) {
        radiance = LIGHT_POWER / distanceSquared * shadowTransmission(point, normal, LIGHT_POSITION);
    }
    vec3 diffuse = albedo * max(incidence, 0.0) * radiance;

    if (hit.material == BOARD) {
        // Blinn–Phong 取法线与半角向量的点积。半角向量位于光线方向和视线方向之间。
        // 此处视线方向为 -ray.direction。
        vec3 halfDirection = normalize(lightDirection - ray.direction);
        float specular = pow(max(dot(normal, halfDirection), 0.0), 42.0) * 0.045;
        return diffuse + radiance * specular;
    }

    // 前方的补光用于球面高光。棋盘的漫反射和投影由主光源决定。
    vec3 toHighlight = HIGHLIGHT_POSITION - point;
    float highlightDistanceSquared = dot(toHighlight, toHighlight);
    vec3 highlightDirection = toHighlight * inversesqrt(highlightDistanceSquared);
    if (dot(normal, highlightDirection) <= 0.0) return diffuse;

    vec3 halfDirection = normalize(highlightDirection - ray.direction);
    float nDotH = max(dot(normal, halfDirection), 0.0);
    // 指数越大，高光越集中。强度系数再单独控制峰值亮度。
    float gloss = hit.material == GLASS ? 225.0 : 115.0;
    float specularStrength = hit.material == GLASS ? 0.85 : 1.45;
    float specular = pow(nDotH, gloss) * specularStrength;
    vec3 highlight = HIGHLIGHT_POWER / highlightDistanceSquared *
        shadowTransmission(point, normal, HIGHLIGHT_POSITION);
    return diffuse + highlight * specular;
}

vec3 traceRay(Ray initialRay) {
    // 深度优先遍历用显式栈实现。处理一个分支时，每层最多积压一条同级路径，栈大小是最大深度加一。
    // 主光线的初始 RGB 权重为 1，每条路径的贡献乘以该路径的累计权重后再加到结果。
    Path stack[MAX_DEPTH + 1];
    stack[0] = Path(initialRay, vec3(1.0), 0);
    int pending = 1;
    vec3 result = vec3(0.0);

    for (int step = 0; step < MAX_RAYS; ++step) {
        // 栈空时结束。否则弹出最近入栈的路径，并查询这条射线遇到的首个表面。
        if (pending == 0) break;
        Path path = stack[--pending];
        Ray ray = path.ray;
        Hit hit = intersectScene(ray, 1e5);
        if (hit.material == 0) {
            result += path.weight * sky(ray.direction);
            continue;
        }

        vec3 point = ray.origin + hit.distance * ray.direction;
        // 玻璃界面的法线统一指向空气。用点积判断射线是否进入玻璃，再让计算光路的法线朝向入射侧。
        bool entering = dot(ray.direction, hit.normal) < 0.0;
        vec3 normal = entering ? hit.normal : -hit.normal;
        vec3 reflection = reflect(ray.direction, normal);

        if (isGlass(hit.material)) {
            // 玻璃的局部项只保留空气射入外球面时的高光，背景和棋盘色由后续路径带回。
            if (entering && hit.material == GLASS) {
                result += path.weight * directLighting(hit, ray, point, normal, vec3(0.0));
            }
            if (path.depth == MAX_DEPTH) {
                // 到达深度上限时按当前方向用天空近似剩余贡献。
                result += path.weight * sky(ray.direction);
                continue;
            }

            // 内球面的法线已经反向，内外界面可共用空气和玻璃的折射率切换逻辑。
            // GLSL 的 refract 根据斯涅尔定律计算方向，发生全反射时返回零向量。
            float fromIor = entering ? 1.0 : GLASS_IOR;
            float toIor = entering ? GLASS_IOR : 1.0;
            vec3 refraction = refract(ray.direction, normal, fromIor / toIor);
            float cosine = clamp(dot(-ray.direction, normal), 0.0, 1.0);
            bool canRefract = dot(refraction, refraction) > 0.0;
            float reflected = canRefract ? fresnel(cosine, fromIor, toIor) : 1.0;
            // 减弱玻璃壳内部的反射重影，保留外表面反射和全反射。
            if (canRefract && (hit.material == GLASS_INNER || !entering)) {
                reflected *= GLASS_INTERNAL_REFLECTANCE_SCALE;
            }

            // 反射留在入射侧，折射越过界面。小于约 0.5% 的分支贡献被截断。
            if (reflected > 0.005) {
                stack[pending++] = Path(Ray(point + normal * (2.0 * EPS), reflection),
                    path.weight * reflected, path.depth + 1);
            }
            if (reflected < 0.995) {
                // 每次离开玻璃时乘入色调的平方根。穿过整个空心球的主透射路径会离开玻璃两次。
                vec3 tint = entering ? vec3(1.0) : sqrt(GLASS_TINT);
                stack[pending++] = Path(Ray(point - normal * (2.0 * EPS), normalize(refraction)),
                    path.weight * (1.0 - reflected) * tint, path.depth + 1);
            }
            continue;
        }

        // 棋盘与镜面球先累加环境光和直接光照。棋盘颜色来自程序生成的格子，镜面额外追踪反射。
        bool isMirror = hit.material == MIRROR;
        vec3 albedo = isMirror ? vec3(0.08, 0.09, 0.10) : checkerColor(point);
        vec3 ambient = albedo * vec3(0.22, 0.25, 0.30);
        result += path.weight * (ambient + directLighting(hit, ray, point, normal, albedo));

        if (isMirror) {
            vec3 reflectionWeight = path.weight * vec3(0.83, 0.88, 0.86);
            if (path.depth < MAX_DEPTH) {
                stack[pending++] = Path(Ray(point + normal * (2.0 * EPS), reflection),
                    reflectionWeight, path.depth + 1);
            } else {
                // 到达深度上限的镜面按反射方向采样背景作为近似。
                result += reflectionWeight * sky(reflection);
            }
        }
    }
    return result;
}

void main() {
    // 用相机位置、观察目标和世界向上方向构造正交基。filmScale 是垂直半视场角的正切。
    vec3 camera = vec3(0.0, 2.65, 8.0);
    vec3 forward = normalize(vec3(0.0, 1.43, 0.0) - camera);
    vec3 right = normalize(cross(forward, vec3(0.0, 1.0, 0.0)));
    vec3 up = cross(right, forward);
    float filmScale = tan(radians(35.0) * 0.5);

    vec3 color = vec3(0.0);
    for (int sampleIndex = 0; sampleIndex < 2; ++sampleIndex) {
        // 沿像素对角线取两个子像素样本，减少球体轮廓和棋盘线条的锯齿。
        // 用高度统一缩放两个轴，得到居中的取样坐标，并保留画布宽高比。
        float offset = sampleIndex == 0 ? -0.25 : 0.25;
        vec2 film = (2.0 * (gl_FragCoord.xy + vec2(offset)) - uResolution) / uResolution.y;
        // 单独缩窄水平视场，使投影比例贴近参考图。
        film.x *= HORIZONTAL_FILM_SCALE;
        vec3 direction = normalize(forward + filmScale * (film.x * right + film.y * up));
        color += traceRay(Ray(camera, direction));
    }

    // 在线性空间平均两个样本。使用 Reinhard 色调映射压缩高亮，再做近似 Gamma 校正以输出到屏幕。
    color *= 0.5;
    vec3 mapped = color / (1.0 + color);
    fragColor = vec4(pow(mapped, vec3(1.0 / 2.2)), 1.0);
}
