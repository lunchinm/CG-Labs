#version 300 es
precision highp float;
precision highp int;

in vec2 v_uv;
out vec4 fragColor;
uniform vec2 u_resolution;
uniform float u_time;

const float EPS = 0.0005;
const float INF = 1e10;
const int NUM_SPHERES = 2;
const int MAX_DEPTH = 5;
const int MAX_RAYS = (1 << (MAX_DEPTH + 1)) - 1;
const int GLASS = 1;
const int GROUND = NUM_SPHERES;
const int GLASS_INNER = GROUND + 1;
const float GLASS_INNER_RADIUS = 0.94;
const float GLASS_INTERNAL_REFLECTANCE_SCALE = 0.10;
const float GLASS_SHADOW_TRANSMITTANCE = 0.234;
const float CHECKER_SCALE = 2.0;

struct Ray {
    vec3 origin;
    vec3 direction;
};

struct Material {
    vec3 albedo;
    vec3 specular;
    float shininess;
    float reflectivity;
    float transparency;
    float ior;
};

struct Sphere {
    vec3 center;
    float radius;
    Material material;
};

struct HitInfo {
    bool hit;
    float t;
    vec3 point;
    vec3 normal;
    Material material;
    int objectId;
};

struct Path {
    Ray ray;
    vec3 weight;
    int depth;
    float traveled;
};

const vec3 LIGHT_BASE_POS = vec3(5.0, 10.5, 5.0);
const float LIGHT_ANGULAR_SPEED = 0.5;
const vec3 LIGHT_COLOR = vec3(1.0);
const float LIGHT_INTENSITY = 1.5;
const vec3 AMBIENT = vec3(0.1, 0.1, 0.15);
const Material GROUND_MATERIAL = Material(vec3(0.7), vec3(0.0), 1.0, 0.0, 0.0, 1.0);
const vec2 BOARD_HALF_SIZE = vec2(10.0);

Sphere spheres[NUM_SPHERES];

void initScene() {
    // 镜面球后移并向右错开，便于同时观察两个球面和各自的地面投影。
    spheres[0] = Sphere(vec3(1.55, 1.3, -0.95), 1.0,
        Material(vec3(0.8), vec3(0.9), 128.0, 0.8, 0.0, 1.0));
    spheres[GLASS] = Sphere(vec3(-0.8, 2.10, 1.05), 1.0,
        Material(vec3(0.97, 0.99, 1.0), vec3(0.9), 160.0, 0.0, 1.0, 1.5));
}

vec3 getLightPosition() {
    // 在 XZ 平面旋转初始位置。光源高度固定，u_time 的单位为秒。
    float angle = u_time * LIGHT_ANGULAR_SPEED;
    float c = cos(angle);
    float s = sin(angle);
    vec2 xz = mat2(c, s, -s, c) * LIGHT_BASE_POS.xz;
    return vec3(xz.x, LIGHT_BASE_POS.y, xz.y);
}

HitInfo intersectSphere(Ray ray, Sphere sphere, int objectId) {
    HitInfo hit;
    hit.hit = false;

    // 射线方向为单位向量，代入球面方程后，二次项系数为 1。
    vec3 offset = ray.origin - sphere.center;
    float halfB = dot(offset, ray.direction);
    float discriminant = halfB * halfB - dot(offset, offset) + sphere.radius * sphere.radius;
    if (discriminant < 0.0) return hit;

    float root = sqrt(discriminant);
    float t = -halfB - root;
    if (t <= EPS) t = -halfB + root;
    if (t <= EPS) return hit;

    vec3 point = ray.origin + t * ray.direction;
    return HitInfo(true, t, point, normalize(point - sphere.center), sphere.material, objectId);
}

HitInfo intersectScene(Ray ray) {
    HitInfo nearest;
    nearest.hit = false;
    nearest.t = INF;

    for (int i = 0; i < NUM_SPHERES; i++) {
        HitInfo hit = intersectSphere(ray, spheres[i], i);
        if (hit.hit && hit.t < nearest.t) nearest = hit;
    }

    // 玻璃壳的内表面和外表面使用同一球心。内表面的法线从玻璃指向空腔。
    Sphere innerSphere = spheres[GLASS];
    innerSphere.radius = GLASS_INNER_RADIUS;
    HitInfo innerHit = intersectSphere(ray, innerSphere, GLASS_INNER);
    if (innerHit.hit && innerHit.t < nearest.t) {
        innerHit.normal = -innerHit.normal;
        nearest = innerHit;
    }

    // 在 y = 0 求平面交点。只有落在 20 × 20 棋盘内的交点参与跟踪。
    if (ray.direction.y < -EPS) {
        float t = -ray.origin.y / ray.direction.y;
        vec3 point = ray.origin + t * ray.direction;
        if (t > EPS && t < nearest.t && all(lessThanEqual(abs(point.xz), BOARD_HALF_SIZE))) {
            nearest = HitInfo(true, t, point,
                vec3(0.0, 1.0, 0.0), GROUND_MATERIAL, GROUND);
        }
    }
    return nearest;
}

// 棋盘的每个坐标轴都对应周期为 2 的正负方波。这个三角波是它的积分。
vec2 checkerIntegral(vec2 coordinate) {
    return 1.0 - abs(mod(coordinate, 2.0) - 1.0);
}

vec3 checkerboardTexture(HitInfo hit, Ray ray, float pixelSlope, float traveled) {
    vec2 tile = hit.point.xz * CHECKER_SCALE;
    // 用完整光路长度估算覆盖范围。玻璃中的多次求交也计入这段距离。
    float width = clamp(traveled * pixelSlope * CHECKER_SCALE / abs(ray.direction.y), 0.001, 8.0);
    vec2 halfWidth = vec2(width * 0.5);
    vec2 average = (checkerIntegral(tile + halfWidth) - checkerIntegral(tile - halfWidth)) / width;
    float red = clamp(0.5 - 0.5 * average.x * average.y, 0.0, 1.0);
    return mix(vec3(1.0, 1.0, 0.0), vec3(1.0, 0.0, 0.0), red);
}

vec3 shadowTransmission(vec3 point, vec3 normal, vec3 lightPosition) {
    vec3 origin = point + normal * (2.0 * EPS);
    vec3 toLight = lightPosition - origin;
    float lightDistance = length(toLight);
    Ray shadowRay = Ray(origin, toLight / lightDistance);
    vec3 transmission = vec3(1.0);

    // 光源和球体都在水平地面上方。球体只有落在阴影线段内时才影响直射光。
    for (int i = 0; i < NUM_SPHERES; i++) {
        HitInfo hit = intersectSphere(shadowRay, spheres[i], i);
        if (!hit.hit || hit.t >= lightDistance) continue;
        if (hit.material.transparency <= 0.0) return vec3(0.0);

        // 只用外球面的入射角估算遮挡。较长的弦对应更清楚的投影，边缘仍平滑过渡。
        float incidence = abs(dot(shadowRay.direction, hit.normal));
        float coverage = smoothstep(0.65, 0.82, incidence);
        transmission *= mix(vec3(1.0), vec3(GLASS_SHADOW_TRANSMITTANCE), coverage);
    }
    return transmission;
}

vec3 localLighting(HitInfo hit, Ray ray, vec3 albedo, vec3 lightPosition) {
    vec3 lightDir = normalize(lightPosition - hit.point);
    vec3 ambient = albedo * AMBIENT;
    float nDotL = dot(hit.normal, lightDir);
    if (nDotL <= 0.0) return ambient;

    vec3 radiance = LIGHT_COLOR * LIGHT_INTENSITY * shadowTransmission(hit.point, hit.normal, lightPosition);
    vec3 halfDir = normalize(lightDir - ray.direction);
    float nDotH = max(dot(hit.normal, halfDir), 0.0);
    vec3 specular = hit.material.specular * pow(nDotH, hit.material.shininess);
    return ambient + radiance * (albedo * nDotL + specular);
}

vec3 getBackgroundColor(vec3 direction) {
    float t = (direction.y + 1.0) * 0.5;
    return mix(vec3(0.1, 0.1, 0.2), vec3(0.5, 0.7, 1.0), t);
}

// 用入射和折射角计算非偏振光的菲涅尔反射率。全反射时直接返回 1。
float fresnel(float cosI, vec3 refracted, vec3 normal, float fromIor, float toIor) {
    if (fromIor == toIor) return 0.0;
    if (dot(refracted, refracted) == 0.0) return 1.0;
    float cosT = max(dot(-refracted, normal), 0.0);
    float s = (fromIor * cosI - toIor * cosT) / (fromIor * cosI + toIor * cosT);
    float p = (toIor * cosI - fromIor * cosT) / (toIor * cosI + fromIor * cosT);
    return 0.5 * (s * s + p * p);
}

vec3 traceRay(Ray initialRay, HitInfo primaryHit, float pixelSlope, vec3 lightPosition) {
    // 深度优先遍历时每层最多留一条同级分支，栈只需要 MAX_DEPTH + 1 项。
    Path stack[MAX_DEPTH + 1];
    stack[0] = Path(initialRay, vec3(1.0), 0, 0.0);
    int pending = 1;
    vec3 color = vec3(0.0);

    for (int step = 0; step < MAX_RAYS; step++) {
        if (pending == 0) break;
        Path path = stack[--pending];
        Ray ray = path.ray;
        HitInfo hit = primaryHit;
        if (path.depth > 0) hit = intersectScene(ray);
        if (!hit.hit) {
            color += path.weight * getBackgroundColor(ray.direction);
            continue;
        }

        float traveled = path.traveled + hit.t;
        Material material = hit.material;
        bool entering = dot(ray.direction, hit.normal) < 0.0;
        vec3 normal = entering ? hit.normal : -hit.normal;
        vec3 reflectDir = reflect(ray.direction, normal);
        vec3 bias = normal * (2.0 * EPS);

        if (material.transparency > 0.0) {
            bool outerEntry = entering && hit.objectId == GLASS;
            if (outerEntry) {
                vec3 diffuseAlbedo = material.albedo * (1.0 - material.transparency);
                color += path.weight * localLighting(hit, ray, diffuseAlbedo, lightPosition);
            }

            vec3 opticalWeight = outerEntry ? path.weight * material.transparency : path.weight;
            if (path.depth == MAX_DEPTH) {
                color += opticalWeight * getBackgroundColor(ray.direction);
                continue;
            }

            float fromIor = entering ? 1.0 : material.ior;
            float toIor = entering ? material.ior : 1.0;
            vec3 refracted = refract(ray.direction, normal, fromIor / toIor);
            float cosI = clamp(dot(-ray.direction, normal), 0.0, 1.0);
            float reflected = fresnel(cosI, refracted, normal, fromIor, toIor);
            // 减弱内界面和外球面背侧的重影。全反射时继续沿反射分支追踪。
            if (dot(refracted, refracted) > 0.0 && !outerEntry) {
                reflected *= GLASS_INTERNAL_REFLECTANCE_SCALE;
            }

            // 反射留在入射侧，折射跨过界面。分支各自追踪并累加一次贡献。
            if (reflected > 0.001) {
                stack[pending++] = Path(Ray(hit.point + bias, reflectDir),
                    opticalWeight * reflected, path.depth + 1, traveled);
            }
            if (reflected < 0.999) {
                vec3 tint = entering ? vec3(1.0) : sqrt(material.albedo);
                stack[pending++] = Path(Ray(hit.point - bias, normalize(refracted)),
                    opticalWeight * (1.0 - reflected) * tint, path.depth + 1, traveled);
            }
            continue;
        }

        vec3 albedo = hit.objectId == GROUND ? checkerboardTexture(hit, ray, pixelSlope, traveled) : material.albedo;
        float reflectivity = path.depth == MAX_DEPTH ? 0.0 : material.reflectivity;
        color += path.weight * (1.0 - reflectivity) * localLighting(hit, ray, albedo, lightPosition);
        if (reflectivity > 0.0) {
            stack[pending++] = Path(Ray(hit.point + bias, reflectDir),
                path.weight * reflectivity, path.depth + 1, traveled);
        }
    }
    return color;
}

void main() {
    initScene();

    vec3 camera = vec3(-0.42, 2.30, 9.0);
    vec3 forward = normalize(vec3(-0.42, 1.20, 0.0) - camera);
    vec3 right = normalize(cross(forward, vec3(0.0, 1.0, 0.0)));
    vec3 up = cross(right, forward);

    // 保持 UV 的 Y 轴朝上，给整圈运动中的两个投影预留足够的水平视野。
    float aspect = u_resolution.x / u_resolution.y;
    float tanHalfFov = tan(radians(45.0) * 0.5) * max(1.0, 1.56 / aspect);
    vec2 film = (v_uv * 2.0 - 1.0) * vec2(aspect, 1.0) * tanHalfFov;
    vec3 cameraDirection = forward + film.x * right + film.y * up;
    float pixelSlope = 2.0 * tanHalfFov / u_resolution.y;

    // 同一帧的所有光路使用同一个光源坐标，直接光、高光和投影随光源同步变化。
    vec3 lightPosition = getLightPosition();
    Ray ray = Ray(camera, normalize(cameraDirection));
    HitInfo primaryHit = intersectScene(ray);
    vec3 color = traceRay(ray, primaryHit, pixelSlope, lightPosition);

    // 玻璃会把远处格子挤到很少的像素里。对命中玻璃的像素补两个子像素样本。
    if (primaryHit.hit && primaryHit.objectId == GLASS) {
        vec3 offset = (right + up) * (0.30 * pixelSlope);
        Ray lower = Ray(camera, normalize(cameraDirection - offset));
        Ray upper = Ray(camera, normalize(cameraDirection + offset));
        color += traceRay(lower, intersectScene(lower), pixelSlope, lightPosition);
        color += traceRay(upper, intersectScene(upper), pixelSlope, lightPosition);
        color /= 3.0;
    }
    vec3 mapped = color / (1.0 + color);
    fragColor = vec4(pow(max(mapped, vec3(0.0)), vec3(1.0 / 2.2)), 1.0);
}
