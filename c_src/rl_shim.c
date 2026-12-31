#include <math.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "raylib.h"
#include "rlgl.h"

#define MAX_MODELS 16
#define MAX_SOUNDS 32

static Model g_models[MAX_MODELS];
static bool g_model_used[MAX_MODELS];

static RenderTexture2D g_cluster_rt;
static bool g_cluster_ready = false;

static Sound g_sounds[MAX_SOUNDS];
static bool g_sound_used[MAX_SOUNDS];
static Music g_engine_music;
static bool g_engine_loaded = false;
static bool g_audio_ready = false;
static float g_engine_cur_pitch = 0.85f;
static float g_engine_last_pitch = 0.85f;
static float g_engine_last_vol = 0.30f;

static float g_cam_x = 0.0f, g_cam_y = 0.0f, g_cam_z = 0.0f;
static float g_fog_r = 168.0f, g_fog_g = 198.0f, g_fog_b = 226.0f;
static float g_sun_factor = 1.0f;
static float g_night_factor = 0.0f;
static float g_warmth = 0.0f;
static float g_fog_dist = 420.0f;

static void copy_cstr(const uint8_t *ptr, size_t len, char *out, size_t out_cap) {
    if (out_cap == 0) return;
    if (ptr == NULL || len == 0) {
        out[0] = '\0';
        return;
    }
    size_t n = len < (out_cap - 1) ? len : (out_cap - 1);
    memcpy(out, ptr, n);
    out[n] = '\0';
}

static Color make_color(uint8_t r, uint8_t g, uint8_t b, uint8_t a) {
    Color c = { r, g, b, a };
    return c;
}

static uint8_t clamp_u8(float v) {
    if (v < 0.0f) return 0;
    if (v > 255.0f) return 255;
    return (uint8_t)v;
}

void rl_set_atmosphere(
    float cam_x, float cam_y, float cam_z,
    uint8_t fog_r, uint8_t fog_g, uint8_t fog_b,
    float sun_factor, float night_factor, float warmth, float fog_dist
) {
    g_cam_x = cam_x;
    g_cam_y = cam_y;
    g_cam_z = cam_z;
    g_fog_r = (float)fog_r;
    g_fog_g = (float)fog_g;
    g_fog_b = (float)fog_b;
    g_sun_factor = sun_factor;
    g_night_factor = night_factor;
    g_warmth = warmth;
    g_fog_dist = (fog_dist > 40.0f) ? fog_dist : 40.0f;
}

static void apply_atmo_color(float wx, float wy, float wz, uint8_t r, uint8_t g, uint8_t b, uint8_t *or_, uint8_t *og, uint8_t *ob) {
    (void)wy;
    float sun_r = (float)r * g_sun_factor * (1.0f + g_warmth * 0.14f);
    float sun_g = (float)g * g_sun_factor * (1.0f + g_warmth * 0.03f);
    float sun_b = (float)b * g_sun_factor * (1.0f - g_warmth * 0.10f);

    float dx = wx - g_cam_x;
    float dz = wz - g_cam_z;
    float dist = sqrtf(dx * dx + dz * dz);
    float fog = 1.0f - expf(-dist / g_fog_dist);
    if (fog > 0.88f) fog = 0.88f;

    *or_ = clamp_u8(sun_r + (g_fog_r - sun_r) * fog);
    *og = clamp_u8(sun_g + (g_fog_g - sun_g) * fog);
    *ob = clamp_u8(sun_b + (g_fog_b - sun_b) * fog);
}

static void apply_fog_only(float wx, float wz, uint8_t r, uint8_t g, uint8_t b, uint8_t *or_, uint8_t *og, uint8_t *ob) {
    float dx = wx - g_cam_x;
    float dz = wz - g_cam_z;
    float dist = sqrtf(dx * dx + dz * dz);
    float fog = 1.0f - expf(-dist / (g_fog_dist * 1.35f));
    if (fog > 0.78f) fog = 0.78f;
    *or_ = clamp_u8((float)r + (g_fog_r - (float)r) * fog);
    *og = clamp_u8((float)g + (g_fog_g - (float)g) * fog);
    *ob = clamp_u8((float)b + (g_fog_b - (float)b) * fog);
}

void rl_draw_sky_dome(
    float cx, float cy, float cz,
    uint8_t zr, uint8_t zg, uint8_t zb,
    uint8_t hr, uint8_t hg, uint8_t hb,
    float sun_elev, float sun_azim, float night_factor
) {
    rlDisableDepthMask();
    rlDisableBackfaceCulling();

    const float R = 750.0f;
    const int segs = 24;
    float mr = (float)hr * 0.55f + (float)zr * 0.45f;
    float mg = (float)hg * 0.55f + (float)zg * 0.45f;
    float mb = (float)hb * 0.55f + (float)zb * 0.45f;

    // Lower band: below horizon (-0.25) -> horizon (0.0) -> mid (0.38) -> zenith (1.0)
    float ring_y[4] = { -0.25f * R, 0.02f * R, 0.42f * R, 0.98f * R };
    float ring_r[4] = { R, R, R * 0.86f, 0.08f * R };
    uint8_t rr[4] = { hr, hr, clamp_u8(mr), zr };
    uint8_t rg[4] = { hg, hg, clamp_u8(mg), zg };
    uint8_t rb[4] = { hb, hb, clamp_u8(mb), zb };

    for (int band = 0; band < 3; band++) {
        rlBegin(RL_QUADS);
        for (int i = 0; i < segs; i++) {
            float a0 = (float)i * (2.0f * 3.14159265f / (float)segs);
            float a1 = (float)(i + 1) * (2.0f * 3.14159265f / (float)segs);
            float c0 = cosf(a0), s0 = sinf(a0);
            float c1 = cosf(a1), s1 = sinf(a1);

            rlColor4ub(rr[band], rg[band], rb[band], 255);
            rlVertex3f(cx + c0 * ring_r[band], cy + ring_y[band], cz + s0 * ring_r[band]);
            rlVertex3f(cx + c1 * ring_r[band], cy + ring_y[band], cz + s1 * ring_r[band]);

            rlColor4ub(rr[band + 1], rg[band + 1], rb[band + 1], 255);
            rlVertex3f(cx + c1 * ring_r[band + 1], cy + ring_y[band + 1], cz + s1 * ring_r[band + 1]);
            rlVertex3f(cx + c0 * ring_r[band + 1], cy + ring_y[band + 1], cz + s0 * ring_r[band + 1]);
        }
        rlEnd();
    }

    // Sun disc + warm halo
    if (sun_elev > -0.15f) {
        float sr_dist = 620.0f;
        float horiz_r = cosf(asinf(fmaxf(-0.9f, fminf(0.95f, sun_elev)))) * sr_dist;
        float sx = cx + cosf(sun_azim) * horiz_r;
        float sy = cy + fmaxf(-0.08f, sun_elev) * sr_dist;
        float sz = cz + sinf(sun_azim) * horiz_r;
        DrawSphere((Vector3){ sx, sy, sz }, 34.0f, make_color(255, 224, 150, 95));
        DrawSphere((Vector3){ sx, sy, sz }, 16.0f, make_color(255, 246, 210, 245));
    }

    // Night moon + stars
    if (night_factor > 0.25f) {
        uint8_t sa = clamp_u8(night_factor * 220.0f);
        DrawSphere((Vector3){ cx - 320.0f, cy + 360.0f, cz - 280.0f }, 14.0f, make_color(235, 240, 250, sa));
        for (int i = 0; i < 42; i++) {
            float ang = (float)i * 2.39996f;
            float elev = 0.22f + (float)((i * 19) % 68) / 100.0f;
            float dist = 640.0f;
            float hr_s = cosf(elev) * dist;
            float stx = cx + cosf(ang) * hr_s;
            float sty = cy + sinf(elev) * dist;
            float stz = cz + sinf(ang) * hr_s;
            DrawCube((Vector3){ stx, sty, stz }, 2.2f, 2.2f, 2.2f, make_color(235, 242, 255, sa));
        }
    }

    rlEnableBackfaceCulling();
    rlEnableDepthMask();
}

void rl_draw_headlight_beams(float cx, float cy, float cz, float yaw_deg, float pitch_deg, float intensity) {
    if (intensity < 0.05f) return;
    uint8_t a_near = clamp_u8(intensity * 92.0f);
    uint8_t a_far = clamp_u8(intensity * 10.0f);

    rlPushMatrix();
    rlTranslatef(cx, cy, cz);
    rlRotatef(yaw_deg, 0.0f, 1.0f, 0.0f);
    rlRotatef(-pitch_deg, 1.0f, 0.0f, 0.0f);

    rlDisableDepthMask();
    rlDisableBackfaceCulling();
    rlBegin(RL_QUADS);
    // Left & right low-beam light carpets projected ahead onto asphalt
    float lx_arr[2] = { -0.92f, 0.92f };
    for (int k = 0; k < 2; k++) {
        float lx = lx_arr[k];
        rlColor4ub(255, 244, 198, a_near);
        rlVertex3f(lx - 0.28f, 0.12f, 5.85f);
        rlVertex3f(lx + 0.28f, 0.12f, 5.85f);
        rlColor4ub(255, 244, 198, a_far);
        rlVertex3f(lx + 2.8f, 0.08f, 34.0f);
        rlVertex3f(lx - 2.8f, 0.08f, 34.0f);
    }
    rlEnd();
    rlEnableBackfaceCulling();
    rlEnableDepthMask();
    rlPopMatrix();
}

static void draw_shaded_box_raw(
    float cx, float cy, float cz,
    float sx, float sy, float sz,
    uint8_t r, uint8_t g, uint8_t b
) {
    uint8_t ar, ag, ab;
    apply_atmo_color(cx, cy, cz, r, g, b, &ar, &ag, &ab);

    float hx = sx * 0.5f;
    float hy = sy * 0.5f;
    float hz = sz * 0.5f;

    float x0 = cx - hx, x1 = cx + hx;
    float y0 = cy - hy, y1 = cy + hy;
    float z0 = cz - hz, z1 = cz + hz;

    rlBegin(RL_QUADS);

    // Top (+Y): warm sunlit
    rlColor4ub(clamp_u8(ar * 1.06f), clamp_u8(ag * 1.06f), clamp_u8(ab * 1.05f), 255);
    rlNormal3f(0.0f, 1.0f, 0.0f);
    rlVertex3f(x0, y1, z1);
    rlVertex3f(x1, y1, z1);
    rlVertex3f(x1, y1, z0);
    rlVertex3f(x0, y1, z0);

    // Front (+Z): warm sun face
    rlColor4ub(clamp_u8(ar * 0.98f), clamp_u8(ag * 0.98f), clamp_u8(ab * 0.96f), 255);
    rlNormal3f(0.0f, 0.0f, 1.0f);
    rlVertex3f(x0, y0, z1);
    rlVertex3f(x1, y0, z1);
    rlVertex3f(x1, y1, z1);
    rlVertex3f(x0, y1, z1);

    // East (+X): medium light
    rlColor4ub(clamp_u8(ar * 0.88f), clamp_u8(ag * 0.88f), clamp_u8(ab * 0.90f), 255);
    rlNormal3f(1.0f, 0.0f, 0.0f);
    rlVertex3f(x1, y0, z1);
    rlVertex3f(x1, y0, z0);
    rlVertex3f(x1, y1, z0);
    rlVertex3f(x1, y1, z1);

    // West (-X): cool shadow side
    rlColor4ub(clamp_u8(ar * 0.76f), clamp_u8(ag * 0.78f), clamp_u8(ab * 0.82f), 255);
    rlNormal3f(-1.0f, 0.0f, 0.0f);
    rlVertex3f(x0, y0, z0);
    rlVertex3f(x0, y0, z1);
    rlVertex3f(x0, y1, z1);
    rlVertex3f(x0, y1, z0);

    // Back (-Z): deep shadow side
    rlColor4ub(clamp_u8(ar * 0.68f), clamp_u8(ag * 0.70f), clamp_u8(ab * 0.75f), 255);
    rlNormal3f(0.0f, 0.0f, -1.0f);
    rlVertex3f(x1, y0, z0);
    rlVertex3f(x0, y0, z0);
    rlVertex3f(x0, y1, z0);
    rlVertex3f(x1, y1, z0);

    rlEnd();
}

static void draw_lit_box_raw(
    float cx, float cy, float cz,
    float sx, float sy, float sz,
    uint8_t r, uint8_t g, uint8_t b
) {
    uint8_t ar, ag, ab;
    apply_fog_only(cx, cz, r, g, b, &ar, &ag, &ab);
    DrawCube((Vector3){ cx, cy, cz }, sx, sy, sz, make_color(ar, ag, ab, 255));
}

void rl_init_window(int32_t width, int32_t height, const uint8_t *title_ptr, size_t title_len) {
    char title[256];
    copy_cstr(title_ptr, title_len, title, sizeof(title));
    SetConfigFlags(FLAG_MSAA_4X_HINT);
    InitWindow((int)width, (int)height, title);
}

void rl_close_window(void) {
    if (g_cluster_ready) {
        UnloadRenderTexture(g_cluster_rt);
        g_cluster_ready = false;
    }
    for (int i = 0; i < MAX_MODELS; i++) {
        if (g_model_used[i]) {
            UnloadModel(g_models[i]);
            g_model_used[i] = false;
        }
    }
    CloseWindow();
}

bool rl_window_should_close(void) {
    return WindowShouldClose();
}

bool rl_is_window_ready(void) {
    return IsWindowReady();
}

void rl_set_target_fps(int32_t fps) {
    SetTargetFPS((int)fps);
}

float rl_get_frame_time(void) {
    return GetFrameTime();
}

double rl_get_time(void) {
    return GetTime();
}

bool rl_is_key_down(int32_t key) {
    return IsKeyDown((int)key);
}

bool rl_is_key_pressed(int32_t key) {
    return IsKeyPressed((int)key);
}

bool rl_is_mouse_button_down(int32_t button) {
    return IsMouseButtonDown((int)button);
}

float rl_get_mouse_delta_x(void) {
    return GetMouseDelta().x;
}

float rl_get_mouse_delta_y(void) {
    return GetMouseDelta().y;
}

void rl_begin_drawing(void) {
    BeginDrawing();
}

void rl_end_drawing(void) {
    EndDrawing();
}

void rl_clear_background(uint8_t r, uint8_t g, uint8_t b, uint8_t a) {
    ClearBackground(make_color(r, g, b, a));
}

void rl_begin_mode3d(float px, float py, float pz, float tx, float ty, float tz, float fovy) {
    Camera3D cam = { 0 };
    cam.position = (Vector3){ px, py, pz };
    cam.target = (Vector3){ tx, ty, tz };
    cam.up = (Vector3){ 0.0f, 1.0f, 0.0f };
    cam.fovy = fovy;
    cam.projection = CAMERA_PERSPECTIVE;
    BeginMode3D(cam);
}

void rl_begin_mode3d_up(
    float px, float py, float pz,
    float tx, float ty, float tz,
    float ux, float uy, float uz,
    float fovy
) {
    Camera3D cam = { 0 };
    cam.position = (Vector3){ px, py, pz };
    cam.target = (Vector3){ tx, ty, tz };
    cam.up = (Vector3){ ux, uy, uz };
    cam.fovy = fovy;
    cam.projection = CAMERA_PERSPECTIVE;
    BeginMode3D(cam);
}

void rl_end_mode3d(void) {
    EndMode3D();
}

void rl_draw_plane(float x, float y, float z, float w, float l, uint8_t r, uint8_t g, uint8_t b, uint8_t a) {
    DrawPlane((Vector3){ x, y, z }, (Vector2){ w, l }, make_color(r, g, b, a));
}

void rl_draw_cube(float x, float y, float z, float sx, float sy, float sz, uint8_t r, uint8_t g, uint8_t b, uint8_t a) {
    DrawCube((Vector3){ x, y, z }, sx, sy, sz, make_color(r, g, b, a));
}

void rl_draw_sphere(float x, float y, float z, float radius, uint8_t r, uint8_t g, uint8_t b, uint8_t a) {
    DrawSphere((Vector3){ x, y, z }, radius, make_color(r, g, b, a));
}

void rl_draw_cylinder(float x, float y, float z, float r_top, float r_bot, float height, int32_t sides, uint8_t r, uint8_t g, uint8_t b, uint8_t a) {
    DrawCylinder((Vector3){ x, y, z }, r_top, r_bot, height, (int)sides, make_color(r, g, b, a));
}

void rl_draw_line3d(float x1, float y1, float z1, float x2, float y2, float z2, uint8_t r, uint8_t g, uint8_t b, uint8_t a) {
    DrawLine3D((Vector3){ x1, y1, z1 }, (Vector3){ x2, y2, z2 }, make_color(r, g, b, a));
}

static void draw_quad_xz(
    float ax, float ay, float az,
    float bx, float by, float bz,
    float cx, float cy, float cz,
    float dx, float dy, float dz,
    uint8_t r, uint8_t g, uint8_t b, uint8_t a
) {
    rlBegin(RL_QUADS);
    rlColor4ub(r, g, b, a);
    rlNormal3f(0.0f, 1.0f, 0.0f);
    rlVertex3f(ax, ay, az);
    rlVertex3f(bx, by, bz);
    rlVertex3f(cx, cy, cz);
    rlVertex3f(dx, dy, dz);
    rlEnd();
}

void rl_draw_road_quad(
    float x1, float y1, float z1,
    float x2, float y2, float z2,
    float half_width, bool draw_dash
) {
    float dx = x2 - x1;
    float dz = z2 - z1;
    float len = sqrtf(dx * dx + dz * dz);
    if (len < 0.001f) return;

    // Right vector in XZ plane for forward (fx, fz): (-fz, fx)
    float fx = dx / len;
    float fz = dz / len;
    float rx = -fz;
    float rz = fx;

    // Main asphalt strip (CCW upward normal +Y)
    float ay1 = y1 + 0.03f;
    float ay2 = y2 + 0.03f;
    draw_quad_xz(
        x1 - rx * half_width, ay1, z1 - rz * half_width,
        x1 + rx * half_width, ay1, z1 + rz * half_width,
        x2 + rx * half_width, ay2, z2 + rz * half_width,
        x2 - rx * half_width, ay2, z2 - rz * half_width,
        52, 55, 62, 255
    );

    // Sidewalks / curbs on left and right edges
    float curb_outer = half_width + 1.2f;
    float cy1 = y1 + 0.10f;
    float cy2 = y2 + 0.10f;
    draw_quad_xz(
        x1 - rx * curb_outer, cy1, z1 - rz * curb_outer,
        x1 - rx * half_width, cy1, z1 - rz * half_width,
        x2 - rx * half_width, cy2, z2 - rz * half_width,
        x2 - rx * curb_outer, cy2, z2 - rz * curb_outer,
        142, 144, 148, 255
    );
    draw_quad_xz(
        x1 + rx * half_width, cy1, z1 + rz * half_width,
        x1 + rx * curb_outer, cy1, z1 + rz * curb_outer,
        x2 + rx * curb_outer, cy2, z2 + rz * curb_outer,
        x2 + rx * half_width, cy2, z2 + rz * half_width,
        142, 144, 148, 255
    );

    // Center dashed lane line
    if (draw_dash) {
        float dw = 0.12f;
        float ly1 = y1 + 0.06f;
        float ly2 = y2 + 0.06f;
        draw_quad_xz(
            x1 - rx * dw, ly1, z1 - rz * dw,
            x1 + rx * dw, ly1, z1 + rz * dw,
            x2 + rx * dw, ly2, z2 + rz * dw,
            x2 - rx * dw, ly2, z2 - rz * dw,
            236, 232, 210, 255
        );
    }
}

static void draw_road_strip_xz(
    float x1, float y1, float z1,
    float x2, float y2, float z2,
    float rx, float rz,
    float off_a, float off_b, float dy_a, float dy_b,
    uint8_t r, uint8_t g, uint8_t b
) {
    draw_quad_xz(
        x1 + rx * off_a, y1 + dy_a, z1 + rz * off_a,
        x1 + rx * off_b, y1 + dy_b, z1 + rz * off_b,
        x2 + rx * off_b, y2 + dy_b, z2 + rz * off_b,
        x2 + rx * off_a, y2 + dy_a, z2 + rz * off_a,
        r, g, b, 255
    );
}

static void draw_ribbon_strip(
    float x1, float y1, float z1, float rx1, float rz1,
    float x2, float y2, float z2, float rx2, float rz2,
    float off_a, float off_b, float dy_a, float dy_b,
    uint8_t r, uint8_t g, uint8_t b
) {
    uint8_t ar1, ag1, ab1, ar2, ag2, ab2;
    apply_atmo_color(x1, y1, z1, r, g, b, &ar1, &ag1, &ab1);
    apply_atmo_color(x2, y2, z2, r, g, b, &ar2, &ag2, &ab2);
    rlBegin(RL_QUADS);
    rlNormal3f(0.0f, 1.0f, 0.0f);
    rlColor4ub(ar1, ag1, ab1, 255);
    rlVertex3f(x1 + rx1 * off_a, y1 + dy_a, z1 + rz1 * off_a);
    rlVertex3f(x1 + rx1 * off_b, y1 + dy_b, z1 + rz1 * off_b);
    rlColor4ub(ar2, ag2, ab2, 255);
    rlVertex3f(x2 + rx2 * off_b, y2 + dy_b, z2 + rz2 * off_b);
    rlVertex3f(x2 + rx2 * off_a, y2 + dy_a, z2 + rz2 * off_a);
    rlEnd();
}

// Non-overlapping, miter-joined road cross section: zero Z-fighting and zero corner gaps.
void rl_draw_road_ribbon_seg(
    float x1, float y1, float z1, float rx1, float rz1,
    float x2, float y2, float z2, float rx2, float rz2,
    float half_width, bool draw_dash, bool is_wet
) {
    uint8_t ar = is_wet ? 36 : 56;
    uint8_t ag = is_wet ? 39 : 59;
    uint8_t ab = is_wet ? 45 : 65;

    uint8_t yr = 216, yg = 172, yb = 34;
    uint8_t wr = draw_dash ? 222 : ar;
    uint8_t wg = draw_dash ? 225 : ag;
    uint8_t wb = draw_dash ? 228 : ab;

    float lane_mid = half_width * 0.5f;
    float d_lo = lane_mid - 0.11f;
    float d_hi = lane_mid + 0.11f;
    float ay = 0.02f;

    // Left terrain shoulder skirt blending sidewalk edge into COP30 DEM
    uint8_t er = is_wet ? 68 : 90;
    uint8_t eg = is_wet ? 78 : 100;
    uint8_t eb = is_wet ? 64 : 82;
    float sw_outer = half_width + 3.4f;
    draw_ribbon_strip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, -sw_outer - 4.5f, -sw_outer, -2.5f, 0.16f, er, eg, eb);

    // Left sidewalk & sloped 3D granite curb
    uint8_t sr = is_wet ? 114 : 148;
    uint8_t sg = is_wet ? 117 : 150;
    uint8_t sb = is_wet ? 122 : 153;
    draw_ribbon_strip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, -sw_outer, -half_width - 0.30f, 0.16f, 0.16f, sr, sg, sb);
    draw_ribbon_strip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, -half_width - 0.30f, -half_width, 0.16f, ay, 118, 120, 126);

    // Left carriageway (strictly partitioned bands, zero overlap)
    draw_ribbon_strip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, -half_width, -d_hi, ay, ay, ar, ag, ab);
    draw_ribbon_strip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, -d_hi, -d_lo, ay, ay, wr, wg, wb);
    draw_ribbon_strip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, -d_lo, -0.22f, ay, ay, ar, ag, ab);

    // Double yellow center line (strictly partitioned)
    draw_ribbon_strip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, -0.22f, -0.07f, ay, ay, yr, yg, yb);
    draw_ribbon_strip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, -0.07f,  0.07f, ay, ay, ar, ag, ab);
    draw_ribbon_strip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2,  0.07f,  0.22f, ay, ay, yr, yg, yb);

    // Right carriageway (strictly partitioned bands, zero overlap)
    draw_ribbon_strip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2,  0.22f,  d_lo, ay, ay, ar, ag, ab);
    draw_ribbon_strip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2,  d_lo,  d_hi, ay, ay, wr, wg, wb);
    draw_ribbon_strip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2,  d_hi,  half_width, ay, ay, ar, ag, ab);

    // Right sloped 3D granite curb & sidewalk
    draw_ribbon_strip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, half_width, half_width + 0.30f, ay, 0.16f, 118, 120, 126);
    draw_ribbon_strip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, half_width + 0.30f, sw_outer, 0.16f, 0.16f, sr, sg, sb);

    // Right terrain shoulder skirt blending sidewalk edge into COP30 DEM
    draw_ribbon_strip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, sw_outer, sw_outer + 4.5f, 0.16f, -2.5f, er, eg, eb);
}

void rl_draw_road_segment_v2(
    float x1, float y1, float z1,
    float x2, float y2, float z2,
    float half_width, bool draw_dash, bool is_wet
) {
    float dx = x2 - x1;
    float dz = z2 - z1;
    float len = sqrtf(dx * dx + dz * dz);
    if (len < 0.001f) return;

    float fx = dx / len;
    float fz = dz / len;
    float rx = -fz;
    float rz = fx;

    uint8_t ar = is_wet ? 34 : 54;
    uint8_t ag = is_wet ? 37 : 57;
    uint8_t ab = is_wet ? 43 : 63;

    // 2-way avenue asphalt carriageway
    draw_road_strip_xz(x1, y1, z1, x2, y2, z2, rx, rz, -half_width, half_width, 0.03f, 0.03f, ar, ag, ab);

    // Double yellow center median line
    draw_road_strip_xz(x1, y1, z1, x2, y2, z2, rx, rz, -0.22f, -0.07f, 0.055f, 0.055f, 224, 178, 32);
    draw_road_strip_xz(x1, y1, z1, x2, y2, z2, rx, rz, 0.07f, 0.22f, 0.055f, 0.055f, 224, 178, 32);

    // Dashed lane dividers for left & right carriageways
    if (draw_dash) {
        float lane_off = half_width * 0.5f;
        draw_road_strip_xz(x1, y1, z1, x2, y2, z2, rx, rz, lane_off - 0.10f, lane_off + 0.10f, 0.055f, 0.055f, 226, 228, 232);
        draw_road_strip_xz(x1, y1, z1, x2, y2, z2, rx, rz, -lane_off - 0.10f, -lane_off + 0.10f, 0.055f, 0.055f, 226, 228, 232);
    }

    // Granite curbs + wide sidewalks
    float sw_outer = half_width + 3.4f;
    draw_road_strip_xz(x1, y1, z1, x2, y2, z2, rx, rz, -half_width - 0.3f, -half_width, 0.14f, 0.03f, 118, 120, 126);
    draw_road_strip_xz(x1, y1, z1, x2, y2, z2, rx, rz, half_width, half_width + 0.3f, 0.03f, 0.14f, 118, 120, 126);

    uint8_t sr = is_wet ? 112 : 148;
    uint8_t sg = is_wet ? 115 : 149;
    uint8_t sb = is_wet ? 120 : 152;
    draw_road_strip_xz(x1, y1, z1, x2, y2, z2, rx, rz, -sw_outer, -half_width - 0.3f, 0.14f, 0.14f, sr, sg, sb);
    draw_road_strip_xz(x1, y1, z1, x2, y2, z2, rx, rz, half_width + 0.3f, sw_outer, 0.14f, 0.14f, sr, sg, sb);

    // Sloped embankment skirts so elevated roads blend into Istanbul hills
    uint8_t er = is_wet ? 64 : 84;
    uint8_t eg = is_wet ? 84 : 108;
    uint8_t eb = is_wet ? 58 : 72;
    draw_road_strip_xz(x1, y1, z1, x2, y2, z2, rx, rz, -sw_outer - 16.0f, -sw_outer, -4.5f, 0.14f, er, eg, eb);
    draw_road_strip_xz(x1, y1, z1, x2, y2, z2, rx, rz, sw_outer, sw_outer + 16.0f, 0.14f, -4.5f, er, eg, eb);
}

void rl_draw_apartment_detailed(
    float x, float y, float z,
    float w, float h, float d,
    uint8_t r, uint8_t g, uint8_t b,
    int32_t seed
) {
    // Ground floor retail / lobby band
    float gf_h = fminf(3.6f, h * 0.28f);
    draw_shaded_box_raw(x, y + gf_h * 0.5f, z, w, gf_h, d, 72, 76, 84);
    // Warm shopfront glass band
    draw_shaded_box_raw(x, y + gf_h * 0.48f, z, w + 0.12f, gf_h * 0.52f, d + 0.12f, 52, 64, 78);
    // Shop awning (tente)
    uint8_t ar = (seed % 3 == 0) ? 175 : ((seed % 3 == 1) ? 45 : 205);
    uint8_t ag = (seed % 3 == 0) ? 48 : ((seed % 3 == 1) ? 95 : 132);
    uint8_t ab = (seed % 3 == 0) ? 48 : ((seed % 3 == 1) ? 148 : 42);
    draw_shaded_box_raw(x, y + gf_h * 0.86f, z, w + 0.75f, 0.28f, d + 0.75f, ar, ag, ab);

    // Upper residential facade
    float upper_h = h - gf_h;
    if (upper_h > 1.0f) {
        draw_shaded_box_raw(x, y + gf_h + upper_h * 0.5f, z, w, upper_h, d, r, g, b);

        // Floor slab/window bands every 3.1m
        int floors = (int)(upper_h / 3.1f);
        if (floors > 7) floors = 7;
        for (int f = 0; f < floors; f++) {
            float wy = y + gf_h + 1.55f + (float)f * 3.1f;
            if (wy + 0.8f > y + h) break;
            int lit_mod = (g_night_factor > 0.35f) ? 2 : 5;
            bool warm_lit = ((seed + f * 7) % lit_mod) == 0;
            if (warm_lit) {
                draw_lit_box_raw(x, wy, z, w + 0.14f, 1.05f, d * 0.74f, 236, 198, 118);
                draw_lit_box_raw(x, wy, z, w * 0.74f, 1.05f, d + 0.14f, 236, 198, 118);
            } else {
                draw_shaded_box_raw(x, wy, z, w + 0.14f, 1.05f, d * 0.74f, 44, 56, 72);
                draw_shaded_box_raw(x, wy, z, w * 0.74f, 1.05f, d + 0.14f, 44, 56, 72);
            }
            // Subtle concrete balcony / floor ledge
            draw_shaded_box_raw(x, wy - 0.75f, z, w + 0.36f, 0.20f, d + 0.36f, clamp_u8(r * 0.86f), clamp_u8(g * 0.86f), clamp_u8(b * 0.86f));
        }
    }

    // Cornice + terracotta hipped roof + Istanbul rooftop water tank
    draw_shaded_box_raw(x, y + h + 0.22f, z, w + 0.55f, 0.44f, d + 0.55f, 210, 206, 198);
    draw_shaded_box_raw(x, y + h + 0.85f, z, w + 0.25f, 0.85f, d + 0.25f, 176, 78, 52);
    draw_shaded_box_raw(x, y + h + 1.55f, z, w * 0.72f, 0.65f, d * 0.72f, 158, 68, 46);
    draw_shaded_box_raw(x + w * 0.22f, y + h + 1.65f, z - d * 0.20f, 1.4f, 1.2f, 1.4f, 185, 188, 194);
}

void rl_draw_mosque_detailed(float x, float y, float z, float w, float h, float d) {
    float base_h = h * 0.62f;
    draw_shaded_box_raw(x, y + base_h * 0.5f, z, w, base_h, d, 234, 224, 204);
    // Arched window bands
    draw_shaded_box_raw(x, y + base_h * 0.38f, z, w + 0.14f, 1.8f, d * 0.70f, 52, 62, 74);
    draw_shaded_box_raw(x, y + base_h * 0.38f, z, w * 0.70f, 1.8f, d + 0.14f, 52, 62, 74);
    draw_shaded_box_raw(x, y + base_h * 0.75f, z, w + 0.14f, 1.3f, d * 0.62f, 52, 62, 74);
    draw_shaded_box_raw(x, y + base_h * 0.75f, z, w * 0.62f, 1.3f, d + 0.14f, 52, 62, 74);

    // Octagonal drum & lead dome
    float dome_r = fminf(w, d) * 0.36f;
    DrawCylinder((Vector3){ x, y + base_h, z }, dome_r * 1.06f, dome_r * 1.12f, 1.6f, 8, make_color(222, 212, 192, 255));
    DrawSphere((Vector3){ x, y + base_h + 1.2f + dome_r * 0.22f, z }, dome_r, make_color(94, 108, 122, 255));
    // Crescent finial (alem)
    DrawCylinder((Vector3){ x, y + base_h + 1.2f + dome_r * 1.15f, z }, 0.05f, 0.16f, 2.2f, 6, make_color(218, 178, 54, 255));

    // 4 small corner domes
    float c_r = dome_r * 0.35f;
    float cxo = w * 0.34f;
    float czo = d * 0.34f;
    DrawSphere((Vector3){ x - cxo, y + base_h + 0.2f, z - czo }, c_r, make_color(94, 108, 122, 255));
    DrawSphere((Vector3){ x + cxo, y + base_h + 0.2f, z - czo }, c_r, make_color(94, 108, 122, 255));
    DrawSphere((Vector3){ x - cxo, y + base_h + 0.2f, z + czo }, c_r, make_color(94, 108, 122, 255));
    DrawSphere((Vector3){ x + cxo, y + base_h + 0.2f, z + czo }, c_r, make_color(94, 108, 122, 255));

    // Minaret + serefe + lead spire (kulah)
    float mx = x + w * 0.45f;
    float mz = z + d * 0.45f;
    float shaft_h = h * 1.22f;
    DrawCylinder((Vector3){ mx, y, mz }, 0.82f, 1.08f, shaft_h, 12, make_color(232, 224, 206, 255));
    DrawCylinder((Vector3){ mx, y + shaft_h * 0.76f, mz }, 1.38f, 1.15f, 0.65f, 12, make_color(205, 196, 178, 255));
    DrawCylinder((Vector3){ mx, y + shaft_h, mz }, 0.02f, 0.92f, 4.8f, 12, make_color(74, 86, 100, 255));
}

void rl_draw_bus_shelter(float x, float y, float z, float yaw_deg, bool is_major) {
    rlPushMatrix();
    rlTranslatef(x, y, z);
    rlRotatef(yaw_deg, 0.0f, 1.0f, 0.0f);

    // Concrete platform pad
    draw_shaded_box_raw(0.0f, 0.12f, 0.0f, 2.2f, 0.24f, 4.6f, 158, 162, 168);

    // IETT blue pole + yellow sign
    DrawCylinder((Vector3){ 0.65f, 0.24f, 1.95f }, 0.07f, 0.07f, 3.25f, 8, make_color(18, 86, 175, 255));
    draw_shaded_box_raw(0.65f, 3.15f, 1.95f, 0.16f, 0.64f, 0.92f, 245, 198, 28);

    // Modern dark steel & tinted glass bus shelter
    draw_shaded_box_raw(-0.65f, 1.35f, -1.65f, 0.10f, 2.4f, 0.10f, 42, 46, 52);
    draw_shaded_box_raw(-0.65f, 1.35f, 1.25f, 0.10f, 2.4f, 0.10f, 42, 46, 52);
    // Glass rear panel
    DrawCube((Vector3){ -0.65f, 1.40f, -0.20f }, 0.04f, 2.15f, 2.80f, make_color(120, 155, 180, 125));
    // Shelter bench & canopy roof
    draw_shaded_box_raw(-0.35f, 0.62f, -0.20f, 0.45f, 0.10f, 2.40f, 176, 120, 64);
    draw_shaded_box_raw(0.0f, 2.58f, -0.20f, 1.65f, 0.12f, 3.25f, 48, 52, 58);

    if (is_major) {
        // Red & white simitci cart beside major stops
        float sx = -0.25f;
        float sz = -3.45f;
        DrawCylinder((Vector3){ sx, 0.30f, sz - 0.55f }, 0.28f, 0.28f, 0.12f, 10, make_color(32, 32, 36, 255));
        DrawCylinder((Vector3){ sx, 0.30f, sz + 0.55f }, 0.28f, 0.28f, 0.12f, 10, make_color(32, 32, 36, 255));
        draw_shaded_box_raw(sx, 0.72f, sz, 0.90f, 0.65f, 1.40f, 205, 36, 36);
        draw_shaded_box_raw(sx, 1.32f, sz, 0.82f, 0.55f, 1.32f, 240, 242, 245);
        draw_shaded_box_raw(sx, 2.15f, sz - 0.38f, 1.15f, 0.12f, 0.76f, 210, 38, 38);
        draw_shaded_box_raw(sx, 2.15f, sz + 0.38f, 1.15f, 0.12f, 0.76f, 246, 246, 246);
    }

    rlPopMatrix();
}

void rl_draw_street_lamp(float x, float y, float z, float yaw_deg, bool lit) {
    bool is_lit = lit || (g_night_factor > 0.28f);
    rlPushMatrix();
    rlTranslatef(x, y, z);
    rlRotatef(yaw_deg, 0.0f, 1.0f, 0.0f);

    uint8_t pr, pg, pb;
    apply_atmo_color(x, y, z, 128, 134, 142, &pr, &pg, &pb);
    DrawCylinder((Vector3){ 0.0f, 0.0f, 0.0f }, 0.09f, 0.14f, 6.8f, 8, make_color(pr, pg, pb, 255));
    DrawCylinderEx((Vector3){ 0.0f, 6.7f, 0.0f }, (Vector3){ 0.0f, 7.1f, 1.6f }, 0.06f, 0.05f, 6, make_color(pr, pg, pb, 255));
    Color lamp_col = is_lit ? make_color(255, 228, 152, 255) : make_color(pr, pg, pb, 255);
    DrawCube((Vector3){ 0.0f, 7.06f, 1.65f }, 0.36f, 0.12f, 0.55f, lamp_col);

    // Warm street light pool onto pavement at dusk / night
    if (is_lit && g_night_factor > 0.20f) {
        uint8_t pa = clamp_u8(g_night_factor * 58.0f);
        DrawCylinder((Vector3){ 0.0f, 0.03f, 2.2f }, 3.4f, 3.4f, 0.01f, 12, make_color(255, 206, 118, pa));
    }

    rlPopMatrix();
}

void rl_draw_tree(float x, float y, float z, float height, int32_t variant) {
    float trunk_h = height * 0.38f;
    DrawCylinder((Vector3){ x, y, z }, 0.18f, 0.28f, trunk_h, 7, make_color(94, 68, 46, 255));
    if (variant == 2) {
        // Slender Istanbul cypress (servi)
        DrawCylinder((Vector3){ x, y + trunk_h * 0.85f, z }, 0.22f, 1.15f, height * 0.72f, 8, make_color(44, 86, 48, 255));
    } else {
        // Layered plane tree (cinar) crown
        float cr = height * 0.30f;
        uint8_t g1 = (variant == 0) ? 106 : 92;
        uint8_t g2 = (variant == 0) ? 124 : 112;
        DrawSphere((Vector3){ x, y + trunk_h + cr * 0.55f, z }, cr, make_color(52, g1, 46, 255));
        DrawSphere((Vector3){ x + cr * 0.35f, y + trunk_h + cr * 0.9f, z - cr * 0.25f }, cr * 0.72f, make_color(64, g2, 52, 255));
    }
}

void rl_draw_traffic_light(float x, float y, float z, float yaw_deg, int32_t phase) {
    rlPushMatrix();
    rlTranslatef(x, y, z);
    rlRotatef(yaw_deg, 0.0f, 1.0f, 0.0f);

    // Pole & cantilever arm extending left over roadway (-X is right; +X is left toward road center)
    DrawCylinder((Vector3){ 0.0f, 0.0f, 0.0f }, 0.11f, 0.14f, 5.4f, 8, make_color(62, 66, 72, 255));
    DrawCylinderEx((Vector3){ 0.0f, 5.2f, 0.0f }, (Vector3){ 3.2f, 5.2f, 0.0f }, 0.08f, 0.07f, 6, make_color(62, 66, 72, 255));

    // Signal housing facing oncoming bus (-Z faces approaching bus)
    draw_shaded_box_raw(2.6f, 4.95f, 0.0f, 0.42f, 1.15f, 0.32f, 28, 30, 34);
    Color c_red = (phase == 2) ? make_color(255, 45, 40, 255) : make_color(68, 22, 22, 255);
    Color c_yel = (phase == 1) ? make_color(255, 195, 25, 255) : make_color(68, 52, 18, 255);
    Color c_grn = (phase == 0) ? make_color(45, 232, 95, 255) : make_color(20, 62, 32, 255);
    DrawCube((Vector3){ 2.6f, 5.28f, -0.17f }, 0.22f, 0.22f, 0.05f, c_red);
    DrawCube((Vector3){ 2.6f, 4.95f, -0.17f }, 0.22f, 0.22f, 0.05f, c_yel);
    DrawCube((Vector3){ 2.6f, 4.62f, -0.17f }, 0.22f, 0.22f, 0.05f, c_grn);

    rlPopMatrix();
}

void rl_draw_crosswalk(float x, float y, float z, float yaw_deg) {
    rlPushMatrix();
    rlTranslatef(x, y, z);
    rlRotatef(yaw_deg, 0.0f, 1.0f, 0.0f);
    uint8_t wr, wg, wb;
    apply_atmo_color(x, y, z, 224, 226, 230, &wr, &wg, &wb);
    // 6 zebra stripes spanning 2-way avenue (-6.2m .. +6.2m)
    for (int i = -3; i <= 2; i++) {
        float sx = (float)i * 2.1f + 1.05f;
        DrawCube((Vector3){ sx, 0.03f, -2.5f }, 0.85f, 0.02f, 2.8f, make_color(wr, wg, wb, 255));
    }
    rlPopMatrix();
}

void rl_draw_skyscraper(float x, float y, float z, float w, float h, float d, int32_t style, double sim_time) {
    uint8_t gr = (style == 0) ? 58 : ((style == 1) ? 70 : 48);
    uint8_t gg = (style == 0) ? 84 : ((style == 1) ? 92 : 68);
    uint8_t gb = (style == 0) ? 112 : ((style == 1) ? 108 : 96);

    float h1 = h * 0.62f;
    float h2 = h * 0.38f;
    draw_shaded_box_raw(x, y + h1 * 0.5f, z, w, h1, d, gr, gg, gb);
    draw_shaded_box_raw(x, y + h1 + h2 * 0.5f, z, w * 0.78f, h2, d * 0.78f, clamp_u8(gr + 10), clamp_u8(gg + 12), clamp_u8(gb + 14));

    // Vertical structural mullions & illuminated night office bands
    int bands = (int)(h / 9.0f);
    if (bands > 12) bands = 12;
    for (int b = 1; b < bands; b++) {
        float by = y + (float)b * 8.5f;
        float bw = (by < y + h1) ? w : (w * 0.78f);
        float bd = (by < y + h1) ? d : (d * 0.78f);
        bool lit = (g_night_factor > 0.25f) && (((b + style) % 2) == 0);
        if (lit) {
            draw_lit_box_raw(x, by, z, bw + 0.18f, 1.4f, bd + 0.18f, 232, 206, 140);
        } else {
            draw_shaded_box_raw(x, by, z, bw + 0.16f, 0.7f, bd + 0.16f, 145, 162, 178);
        }
    }

    // Rooftop spire + blinking red aviation beacon
    DrawCylinder((Vector3){ x, y + h, z }, 0.22f, 0.45f, 12.0f, 6, make_color(170, 176, 184, 255));
    if (sin(sim_time * 3.2 + (double)style) > 0.15) {
        DrawSphere((Vector3){ x, y + h + 12.2f, z }, 0.75f, make_color(255, 42, 42, 255));
    }
}

void rl_draw_halic_water_and_ferry(float x, float y, float z, float yaw_deg, float span_x, float span_z, double sim_time) {
    uint8_t wr, wg, wb;
    apply_atmo_color(x, y, z, 28, 86, 118, &wr, &wg, &wb);

    rlPushMatrix();
    rlTranslatef(x, y, z);
    rlRotatef(yaw_deg, 0.0f, 1.0f, 0.0f);

    // Shimmering Golden Horn surface
    DrawPlane((Vector3){ 0.0f, 0.0f, 0.0f }, (Vector2){ span_x, span_z }, make_color(wr, wg, wb, 255));

    // Moving Istanbul Sehir Hatlari Ferry cruising along Halic
    float ferry_z = fmodf((float)sim_time * 5.5f, span_z * 0.72f) - span_z * 0.36f;
    float fx = -18.0f;
    // Wake foam trail behind ferry
    DrawPlane((Vector3){ fx, 0.04f, ferry_z - 22.0f }, (Vector2){ 5.2f, 24.0f }, make_color(185, 212, 224, 130));
    // Red waterline + white passenger hull + cabins
    draw_shaded_box_raw(fx, 0.45f, ferry_z, 8.2f, 1.1f, 34.0f, 165, 42, 42);
    draw_shaded_box_raw(fx, 2.1f, ferry_z, 8.4f, 2.4f, 33.0f, 238, 240, 244);
    draw_shaded_box_raw(fx, 4.3f, ferry_z - 1.0f, 6.8f, 2.2f, 24.0f, 234, 236, 240);
    // Illuminated cabin windows
    draw_lit_box_raw(fx, 4.4f, ferry_z - 1.0f, 6.95f, 0.9f, 20.5f, 240, 210, 135);
    // Classic yellow funnel with dark rim
    DrawCylinder((Vector3){ fx, 5.4f, ferry_z + 2.0f }, 0.95f, 1.15f, 3.8f, 10, make_color(238, 186, 32, 255));
    DrawCylinder((Vector3){ fx, 9.0f, ferry_z + 2.0f }, 1.0f, 1.0f, 0.6f, 10, make_color(34, 36, 40, 255));

    rlPopMatrix();
}

void rl_draw_gantry(float x, float y, float z, float yaw_deg, int32_t variant) {
    rlPushMatrix();
    rlTranslatef(x, y, z);
    rlRotatef(yaw_deg, 0.0f, 1.0f, 0.0f);

    // Steel columns on both sidewalks & overhead truss beam
    DrawCylinder((Vector3){ -8.2f, 0.0f, 0.0f }, 0.22f, 0.26f, 6.4f, 8, make_color(142, 148, 156, 255));
    DrawCylinder((Vector3){  8.2f, 0.0f, 0.0f }, 0.22f, 0.26f, 6.4f, 8, make_color(142, 148, 156, 255));
    draw_shaded_box_raw(0.0f, 6.2f, 0.0f, 17.0f, 0.42f, 0.42f, 148, 154, 162);

    // Green TEM / Blue D-100 sign boards facing oncoming bus (-Z)
    uint8_t sr = (variant == 0) ? 24 : 20;
    uint8_t sg = (variant == 0) ? 112 : 82;
    uint8_t sb = (variant == 0) ? 62 : 168;
    draw_shaded_box_raw(3.2f, 5.9f, -0.30f, 5.2f, 1.65f, 0.14f, sr, sg, sb);
    draw_shaded_box_raw(-3.2f, 5.9f, -0.30f, 4.4f, 1.65f, 0.14f, 20, 82, 168);
    // White lettering stripes
    DrawCube((Vector3){ 3.2f, 6.18f, -0.38f }, 3.8f, 0.22f, 0.02f, make_color(240, 242, 245, 255));
    DrawCube((Vector3){ 3.2f, 5.66f, -0.38f }, 2.6f, 0.20f, 0.02f, make_color(240, 242, 245, 255));
    DrawCube((Vector3){ -3.2f, 5.95f, -0.38f }, 2.8f, 0.24f, 0.02f, make_color(240, 242, 245, 255));

    rlPopMatrix();
}

void rl_draw_turkish_flag(float x, float y, float z, float height, double sim_time) {
    DrawCylinder((Vector3){ x, y, z }, 0.08f, 0.14f, height, 8, make_color(222, 226, 232, 255));
    DrawSphere((Vector3){ x, y + height + 0.15f, z }, 0.18f, make_color(228, 186, 48, 255));

    float fy = y + height - 1.2f;
    for (int i = 0; i < 6; i++) {
        float ox = 0.35f + (float)i * 0.58f;
        float wave = sinf((float)sim_time * 4.5f - (float)i * 0.7f) * 0.14f;
        draw_shaded_box_raw(x + ox, fy, z + wave, 0.60f, 2.2f, 0.06f, 220, 22, 30);
        if (i == 1) {
            // Crescent moon hint
            DrawCube((Vector3){ x + ox, fy, z + wave + 0.05f }, 0.42f, 0.68f, 0.03f, make_color(248, 248, 250, 255));
        } else if (i == 2) {
            // Star hint
            DrawCube((Vector3){ x + ox - 0.1f, fy + 0.05f, z + wave + 0.05f }, 0.24f, 0.24f, 0.03f, make_color(248, 248, 250, 255));
        }
    }
}

void rl_draw_historic_wall(float x, float y, float z, float yaw_deg, float length) {
    rlPushMatrix();
    rlTranslatef(x, y, z);
    rlRotatef(yaw_deg, 0.0f, 1.0f, 0.0f);

    // Byzantium-Ottoman alternating limestone & brick bands + battlements
    draw_shaded_box_raw(0.0f, 5.2f, 0.0f, 3.8f, 10.4f, length, 188, 174, 148);
    draw_shaded_box_raw(0.0f, 3.2f, 0.0f, 3.92f, 0.75f, length, 152, 84, 64);
    draw_shaded_box_raw(0.0f, 6.8f, 0.0f, 3.92f, 0.75f, length, 152, 84, 64);

    int merlons = (int)(length / 4.0f);
    for (int i = 0; i < merlons; i++) {
        float mz = -length * 0.5f + 2.0f + (float)i * 4.0f;
        draw_shaded_box_raw(0.0f, 11.1f, mz, 3.2f, 1.4f, 2.0f, 182, 168, 142);
    }

    rlPopMatrix();
}

void rl_draw_traffic_vehicle(
    float cx, float cy, float cz,
    float yaw_deg, float pitch_deg,
    int32_t vtype, int32_t color_idx,
    bool braking, bool headlights
) {
    rlPushMatrix();
    rlTranslatef(cx, cy, cz);
    rlRotatef(yaw_deg, 0.0f, 1.0f, 0.0f);
    rlRotatef(-pitch_deg, 1.0f, 0.0f, 0.0f);

    uint8_t br = 185, bg = 188, bb = 194;
    if (vtype == 0) {
        // Istanbul Yellow Taxi
        br = 242; bg = 192; bb = 22;
    } else if (vtype == 2) {
        // Istanbul Dolmus / Minibus
        br = 236; bg = 238; bb = 240;
    } else if (vtype == 3) {
        // Commercial white van
        br = 232; bg = 234; bb = 238;
    } else {
        switch (color_idx % 5) {
            case 0: br = 224; bg = 226; bb = 230; break;
            case 1: br = 54;  bg = 64;  bb = 78;  break;
            case 2: br = 148; bg = 46;  bb = 48;  break;
            case 3: br = 76;  bg = 92;  bb = 110; break;
            default: br = 52; bg = 82;  bb = 68;  break;
        }
    }

    float w = 1.84f;
    float len = 4.25f;
    float body_h = 0.72f;
    if (vtype == 2) {
        w = 2.02f; len = 5.35f; body_h = 1.05f;
    } else if (vtype == 3) {
        w = 1.98f; len = 4.95f; body_h = 1.15f;
    } else if (vtype == 4) {
        w = 1.76f; len = 3.80f; body_h = 0.70f;
    }

    float wz = len * 0.31f;
    float wx = w * 0.46f;
    DrawCube((Vector3){ -wx, 0.32f,  wz }, 0.24f, 0.64f, 0.64f, make_color(24, 24, 26, 255));
    DrawCube((Vector3){  wx, 0.32f,  wz }, 0.24f, 0.64f, 0.64f, make_color(24, 24, 26, 255));
    DrawCube((Vector3){ -wx, 0.32f, -wz }, 0.24f, 0.64f, 0.64f, make_color(24, 24, 26, 255));
    DrawCube((Vector3){  wx, 0.32f, -wz }, 0.24f, 0.64f, 0.64f, make_color(24, 24, 26, 255));

    // Lower chassis body
    draw_shaded_box_raw(0.0f, 0.32f + body_h * 0.5f, 0.0f, w, body_h, len, br, bg, bb);

    if (vtype == 2 || vtype == 3) {
        // High cabin for dolmus / panelvan
        draw_shaded_box_raw(0.0f, 0.32f + body_h + 0.48f, -0.10f, w * 0.94f, 0.92f, len * 0.88f, br, bg, bb);
        // Dark window band
        DrawCube((Vector3){ 0.0f, 0.32f + body_h + 0.52f, len * 0.36f }, w * 0.88f, 0.68f, 0.06f, make_color(28, 36, 46, 255));
        if (vtype == 2) {
            // Dolmus sky-blue side stripe & side windows
            DrawCube((Vector3){ 0.0f, 0.32f + body_h + 0.50f, -0.10f }, w * 0.96f, 0.62f, len * 0.72f, make_color(30, 38, 48, 255));
            DrawCube((Vector3){ 0.0f, 0.32f + body_h * 0.78f, 0.0f }, w + 0.04f, 0.18f, len * 0.92f, make_color(36, 126, 206, 255));
        }
    } else {
        // Sedan / Taxi / Hatchback greenhouse cabin
        float cab_len = (vtype == 4) ? len * 0.62f : len * 0.52f;
        float cab_z = (vtype == 4) ? -0.35f : -0.22f;
        draw_shaded_box_raw(0.0f, 0.32f + body_h + 0.30f, cab_z, w * 0.86f, 0.58f, cab_len, 32, 38, 48);
        draw_shaded_box_raw(0.0f, 0.32f + body_h + 0.59f, cab_z, w * 0.82f, 0.06f, cab_len * 0.88f, br, bg, bb);
    }

    if (vtype == 0) {
        // Taxi roof sign & dark side checker band
        DrawCube((Vector3){ 0.0f, 0.32f + body_h + 0.68f, -0.15f }, 0.52f, 0.16f, 0.22f, make_color(255, 224, 95, 255));
        DrawCube((Vector3){ 0.0f, 0.32f + body_h * 0.62f, 0.0f }, w + 0.03f, 0.12f, len * 0.75f, make_color(32, 32, 36, 255));
    }

    // Headlights & dynamic brake tail lights
    float fz = len * 0.5f + 0.02f;
    float lx = w * 0.36f;
    Color h_col = headlights ? make_color(255, 248, 205, 255) : make_color(195, 200, 205, 255);
    DrawCube((Vector3){ -lx, 0.68f, fz }, 0.32f, 0.16f, 0.05f, h_col);
    DrawCube((Vector3){  lx, 0.68f, fz }, 0.32f, 0.16f, 0.05f, h_col);

    Color t_col = braking ? make_color(255, 32, 32, 255) : make_color(135, 24, 24, 255);
    DrawCube((Vector3){ -lx, 0.72f, -fz }, 0.34f, 0.18f, 0.05f, t_col);
    DrawCube((Vector3){  lx, 0.72f, -fz }, 0.34f, 0.18f, 0.05f, t_col);

    rlPopMatrix();
}

void rl_draw_human(
    float x, float y, float z,
    float yaw_deg, float walk_phase,
    uint8_t coat_r, uint8_t coat_g, uint8_t coat_b,
    uint8_t pants_r, uint8_t pants_g, uint8_t pants_b
) {
    rlPushMatrix();
    rlTranslatef(x, y, z);
    rlRotatef(yaw_deg, 0.0f, 1.0f, 0.0f);

    float swing = sinf(walk_phase) * 28.0f;

    // Left & right legs pivoting at hip (y = 0.76m)
    rlPushMatrix();
    rlTranslatef(0.10f, 0.76f, 0.0f);
    rlRotatef(swing, 1.0f, 0.0f, 0.0f);
    draw_shaded_box_raw(0.0f, -0.38f, 0.0f, 0.13f, 0.76f, 0.15f, pants_r, pants_g, pants_b);
    rlPopMatrix();

    rlPushMatrix();
    rlTranslatef(-0.10f, 0.76f, 0.0f);
    rlRotatef(-swing, 1.0f, 0.0f, 0.0f);
    draw_shaded_box_raw(0.0f, -0.38f, 0.0f, 0.13f, 0.76f, 0.15f, pants_r, pants_g, pants_b);
    rlPopMatrix();

    // Torso / jacket
    draw_shaded_box_raw(0.0f, 1.06f, 0.0f, 0.38f, 0.56f, 0.22f, coat_r, coat_g, coat_b);

    // Left & right arms pivoting at shoulder (y = 1.28m)
    rlPushMatrix();
    rlTranslatef(0.24f, 1.28f, 0.0f);
    rlRotatef(-swing * 0.8f, 1.0f, 0.0f, 0.0f);
    draw_shaded_box_raw(0.0f, -0.24f, 0.0f, 0.10f, 0.48f, 0.11f, coat_r, coat_g, coat_b);
    rlPopMatrix();

    rlPushMatrix();
    rlTranslatef(-0.24f, 1.28f, 0.0f);
    rlRotatef(swing * 0.8f, 1.0f, 0.0f, 0.0f);
    draw_shaded_box_raw(0.0f, -0.24f, 0.0f, 0.10f, 0.48f, 0.11f, coat_r, coat_g, coat_b);
    rlPopMatrix();

    // Head & hair
    DrawSphere((Vector3){ 0.0f, 1.48f, 0.0f }, 0.12f, make_color(218, 178, 148, 255));
    DrawSphere((Vector3){ 0.0f, 1.52f, -0.02f }, 0.115f, make_color(44, 34, 28, 255));

    rlPopMatrix();
}

void rl_draw_oriented_box(
    float cx, float cy, float cz,
    float yaw_deg, float pitch_deg,
    float ox, float oy, float oz,
    float sx, float sy, float sz,
    uint8_t r, uint8_t g, uint8_t b, uint8_t a
) {
    rlPushMatrix();
    rlTranslatef(cx, cy, cz);
    rlRotatef(yaw_deg, 0.0f, 1.0f, 0.0f);
    rlRotatef(-pitch_deg, 1.0f, 0.0f, 0.0f);
    DrawCube((Vector3){ ox, oy, oz }, sx, sy, sz, make_color(r, g, b, a));
    rlPopMatrix();
}

static void draw_cluster_dial(
    int cx, int cy, int radius,
    float frac,
    int tick_count,
    int red_from_tick,
    const char *const *labels,
    int label_step,
    const char *caption
) {
    const float deg2rad = 3.14159265f / 180.0f;
    DrawCircle(cx, cy, (float)radius, make_color(18, 22, 30, 255));
    DrawCircleLines(cx, cy, (float)radius, make_color(84, 94, 112, 255));
    DrawCircleLines(cx, cy, (float)(radius - 3), make_color(40, 46, 58, 255));

    for (int i = 0; i <= tick_count; i++) {
        float t = (float)i / (float)tick_count;
        float ang = (135.0f + t * 270.0f) * deg2rad;
        float ca = cosf(ang);
        float sa = sinf(ang);
        bool major = (i % label_step) == 0;
        bool is_red = (red_from_tick >= 0 && i >= red_from_tick);
        float r_outer = (float)(radius - 8);
        float r_inner = major ? (float)(radius - 26) : (float)(radius - 17);
        Color tc = is_red ? make_color(242, 82, 62, 255)
                          : (major ? make_color(235, 240, 248, 255) : make_color(126, 138, 156, 255));
        DrawLineEx(
            (Vector2){ (float)cx + ca * r_inner, (float)cy + sa * r_inner },
            (Vector2){ (float)cx + ca * r_outer, (float)cy + sa * r_outer },
            major ? 4.5f : 2.5f,
            tc
        );
        if (major && labels != NULL) {
            const char *lbl = labels[i / label_step];
            int tw = MeasureText(lbl, 26);
            float lr = (float)(radius - 46);
            int lx = (int)((float)cx + ca * lr) - tw / 2;
            int ly = (int)((float)cy + sa * lr) - 13;
            DrawText(lbl, lx, ly, 26, is_red ? make_color(248, 96, 78, 255) : make_color(235, 240, 248, 255));
        }
    }

    int cw = MeasureText(caption, 22);
    DrawText(caption, cx - cw / 2, cy + 62, 22, make_color(154, 166, 184, 255));

    float clamped = fmaxf(0.0f, fminf(1.0f, frac));
    float needle_ang = (135.0f + clamped * 270.0f) * deg2rad;
    float nx = cosf(needle_ang);
    float ny = sinf(needle_ang);
    DrawLineEx(
        (Vector2){ (float)cx - nx * 20.0f, (float)cy - ny * 20.0f },
        (Vector2){ (float)cx + nx * (float)(radius - 18), (float)cy + ny * (float)(radius - 18) },
        6.0f,
        make_color(246, 84, 48, 255)
    );
    DrawCircle(cx, cy, 14.0f, make_color(44, 48, 56, 255));
    DrawCircle(cx, cy, 8.0f, make_color(220, 226, 236, 255));
}

void rl_update_cockpit_cluster(
    float speed_kmh, float rpm, int32_t gear, float air_bar, int32_t passengers,
    bool left_sig, bool right_sig, bool doors_open, bool handbrake,
    bool harsh_g, bool headlights_on, double sim_time
) {
    if (!g_cluster_ready) {
        g_cluster_rt = LoadRenderTexture(1024, 448);
        SetTextureFilter(g_cluster_rt.texture, TEXTURE_FILTER_BILINEAR);
        g_cluster_ready = true;
    }

    BeginTextureMode(g_cluster_rt);
    ClearBackground(make_color(12, 16, 22, 255));
    DrawRectangleLines(4, 4, 1016, 440, make_color(56, 64, 78, 255));
    DrawRectangleLines(7, 7, 1010, 434, make_color(30, 35, 44, 255));

    static const char *const spd_labels[] = { "0", "20", "40", "60", "80", "100" };
    float spd_abs = fabsf(speed_kmh);
    draw_cluster_dial(206, 232, 156, spd_abs / 100.0f, 10, -1, spd_labels, 2, "km/h");

    static const char *const rpm_labels[] = { "0", "5", "10", "15", "20", "25" };
    draw_cluster_dial(818, 232, 156, rpm / 2500.0f, 10, 8, rpm_labels, 2, "x100");

    // Center digital info display
    DrawRectangle(384, 66, 256, 308, make_color(18, 22, 30, 255));
    DrawRectangleLines(384, 66, 256, 308, make_color(68, 78, 94, 255));

    char buf[32];
    int spd_int = (int)roundf(spd_abs);
    snprintf(buf, sizeof(buf), "%d", spd_int);
    int sw = MeasureText(buf, 92);
    DrawText(buf, 512 - sw / 2, 78, 92, make_color(248, 250, 255, 255));
    int uw = MeasureText("km/h", 22);
    DrawText("km/h", 512 - uw / 2, 168, 22, make_color(146, 156, 174, 255));

    const char *g_str = "D";
    if (gear < 0) g_str = "R";
    else if (gear == 0) g_str = "N";
    else if (gear == 1) g_str = "D1";
    else if (gear == 2) g_str = "D2";
    else if (gear == 3) g_str = "D3";
    else if (gear == 4) g_str = "D4";
    else if (gear == 5) g_str = "D5";
    else if (gear == 6) g_str = "D6";
    int gw = MeasureText(g_str, 58);
    DrawText(g_str, 512 - gw / 2, 200, 58, make_color(245, 192, 54, 255));

    float air_frac = fmaxf(0.0f, fminf(1.0f, air_bar / 10.0f));
    bool low_air = air_bar < 6.0f;
    DrawRectangle(412, 272, 200, 11, make_color(38, 44, 56, 255));
    DrawRectangle(
        412, 272, (int)(air_frac * 200.0f), 11,
        low_air ? make_color(236, 74, 62, 255) : make_color(84, 204, 232, 255)
    );
    snprintf(buf, sizeof(buf), "%.1f bar", air_bar);
    int aw = MeasureText(buf, 28);
    DrawText(buf, 512 - aw / 2, 292, 28, low_air ? make_color(242, 94, 82, 255) : make_color(188, 222, 236, 255));

    snprintf(buf, sizeof(buf), "%d yolcu", passengers);
    int pw = MeasureText(buf, 26);
    DrawText(buf, 512 - pw / 2, 330, 26, make_color(178, 188, 204, 255));

    // Top status strip: signals, harsh G, headlights
    bool blink_on = sin(sim_time * 7.5) > 0.0;
    if (left_sig && blink_on) {
        DrawText("<", 44, 12, 44, make_color(72, 238, 118, 255));
    }
    if (right_sig && blink_on) {
        DrawText(">", 948, 12, 44, make_color(72, 238, 118, 255));
    }
    if (harsh_g) {
        DrawRectangle(384, 18, 68, 36, make_color(232, 124, 38, 255));
        DrawText("G", 408, 23, 26, make_color(255, 255, 255, 255));
    }
    if (headlights_on) {
        DrawRectangle(468, 18, 96, 36, make_color(34, 146, 132, 255));
        DrawText("FAR", 488, 23, 26, make_color(238, 254, 250, 255));
    }

    // Bottom status strip: door & parking brake pills
    if (doors_open) {
        DrawRectangle(384, 386, 120, 38, make_color(232, 158, 42, 255));
        DrawText("KAPI", 411, 392, 26, make_color(16, 18, 22, 255));
    }
    if (handbrake) {
        DrawRectangle(520, 386, 120, 38, make_color(220, 56, 52, 255));
        DrawText("(P)", 558, 392, 26, make_color(250, 250, 252, 255));
    }

    EndTextureMode();
}

static void draw_torus_rim(float major_r, float minor_r, int major_segs, int minor_segs) {
    const float two_pi = 2.0f * 3.14159265f;
    rlBegin(RL_QUADS);
    for (int i = 0; i < major_segs; i++) {
        float a0 = (float)i * two_pi / (float)major_segs;
        float a1 = (float)(i + 1) * two_pi / (float)major_segs;
        float ca0 = cosf(a0), sa0 = sinf(a0);
        float ca1 = cosf(a1), sa1 = sinf(a1);
        bool is_top = (i == major_segs / 4 - 1 || i == major_segs / 4);
        float br = is_top ? 242.0f : 38.0f;
        float bg = is_top ? 194.0f : 41.0f;
        float bb = is_top ? 32.0f : 48.0f;

        for (int j = 0; j < minor_segs; j++) {
            float b0 = (float)j * two_pi / (float)minor_segs;
            float b1 = (float)(j + 1) * two_pi / (float)minor_segs;
            float cb0 = cosf(b0), sb0 = sinf(b0);
            float cb1 = cosf(b1), sb1 = sinf(b1);

            float nx = ca0 * cb0;
            float ny = sa0 * cb0;
            float nz = sb0;
            float shade = 0.68f + 0.26f * ny - 0.16f * nz;
            if (shade < 0.45f) shade = 0.45f;
            if (shade > 1.15f) shade = 1.15f;
            rlColor4ub(clamp_u8(br * shade), clamp_u8(bg * shade), clamp_u8(bb * shade), 255);
            rlNormal3f(nx, ny, nz);

            float r0 = major_r + minor_r * cb0;
            float r1 = major_r + minor_r * cb1;
            rlVertex3f(r0 * ca0, r0 * sa0, minor_r * sb0);
            rlVertex3f(r0 * ca1, r0 * sa1, minor_r * sb0);
            rlVertex3f(r1 * ca1, r1 * sa1, minor_r * sb1);
            rlVertex3f(r1 * ca0, r1 * sa0, minor_r * sb1);
        }
    }
    rlEnd();
}

void rl_draw_cockpit(
    float cx, float cy, float cz,
    float yaw_deg, float pitch_deg, float roll_deg,
    float steer_wheel_deg, float wiper_phase,
    float speed_kmh, float rpm, int32_t gear, float door_anim, float akbil_flash,
    bool left_sig, bool right_sig, bool doors_open, bool handbrake, bool headlights_on,
    bool is_wet, double sim_time
) {
    (void)speed_kmh;
    (void)rpm;
    (void)left_sig;
    (void)right_sig;
    (void)sim_time;

    rlPushMatrix();
    rlTranslatef(cx, cy, cz);
    rlRotatef(yaw_deg, 0.0f, 1.0f, 0.0f);
    rlRotatef(-pitch_deg, 1.0f, 0.0f, 0.0f);
    rlRotatef(-roll_deg, 0.0f, 0.0f, 1.0f);

    // Lower front bulkhead & main dashboard deck pushed cleanly forward (+X is left/driver side)
    DrawCube((Vector3){ 0.0f, 1.16f, 5.50f }, 2.48f, 0.96f, 0.36f, make_color(30, 33, 38, 255));
    DrawCube((Vector3){ 0.36f, 1.66f, 5.38f }, 1.68f, 0.14f, 0.40f, make_color(42, 46, 54, 255));
    DrawCube((Vector3){ 0.36f, 1.725f, 5.185f }, 1.68f, 0.022f, 0.025f, make_color(66, 72, 84, 255));

    // Sleek, low-profile driver instrument binnacle hood & bezel (zero cluster obstruction)
    DrawCube((Vector3){ 0.76f, 1.995f, 5.26f }, 0.52f, 0.024f, 0.16f, make_color(30, 34, 40, 255));
    DrawCube((Vector3){ 1.015f, 1.875f, 5.26f }, 0.022f, 0.22f, 0.16f, make_color(30, 34, 40, 255));
    DrawCube((Vector3){ 0.505f, 1.875f, 5.26f }, 0.022f, 0.22f, 0.16f, make_color(30, 34, 40, 255));
    DrawCube((Vector3){ 0.76f, 1.875f, 5.30f }, 0.50f, 0.22f, 0.04f, make_color(20, 23, 28, 255));

    // Textured dynamic instrument cluster inside binnacle
    if (g_cluster_ready) {
        const float hw = 0.24f;
        const float hh = 0.105f;
        rlPushMatrix();
        rlTranslatef(0.76f, 1.875f, 5.22f);
        rlRotatef(14.0f, 1.0f, 0.0f, 0.0f);
        rlDisableBackfaceCulling();
        rlSetTexture(g_cluster_rt.texture.id);
        rlBegin(RL_QUADS);
        rlColor4ub(255, 255, 255, 255);
        rlNormal3f(0.0f, 0.0f, -1.0f);
        rlTexCoord2f(0.0f, 0.0f);
        rlVertex3f(+hw, -hh, 0.0f);
        rlTexCoord2f(1.0f, 0.0f);
        rlVertex3f(-hw, -hh, 0.0f);
        rlTexCoord2f(1.0f, 1.0f);
        rlVertex3f(-hw, +hh, 0.0f);
        rlTexCoord2f(0.0f, 1.0f);
        rlVertex3f(+hw, +hh, 0.0f);
        rlEnd();
        rlSetTexture(0);
        rlEnableBackfaceCulling();
        rlPopMatrix();
    }

    // Center/right switch console (D-N-R gear buttons, door switch, lights/wipers)
    rlPushMatrix();
    rlTranslatef(0.24f, 1.745f, 5.24f);
    rlRotatef(20.0f, 1.0f, 0.0f, 0.0f);
    DrawCube((Vector3){ 0.0f, 0.0f, 0.0f }, 0.46f, 0.055f, 0.20f, make_color(34, 38, 44, 255));
    // D, N, R push buttons
    Color d_col = (gear > 0) ? make_color(58, 205, 102, 255) : make_color(64, 68, 76, 255);
    Color n_col = (gear == 0) ? make_color(236, 178, 46, 255) : make_color(64, 68, 76, 255);
    Color r_col = (gear < 0) ? make_color(228, 66, 58, 255) : make_color(64, 68, 76, 255);
    DrawCube((Vector3){ +0.16f, 0.032f, -0.02f }, 0.048f, 0.016f, 0.060f, d_col);
    DrawCube((Vector3){ +0.095f, 0.032f, -0.02f }, 0.048f, 0.016f, 0.060f, n_col);
    DrawCube((Vector3){ +0.030f, 0.032f, -0.02f }, 0.048f, 0.016f, 0.060f, r_col);
    // Door button & headlight / wiper rocker switches
    Color door_btn = doors_open ? make_color(238, 128, 44, 255) : make_color(68, 74, 84, 255);
    Color head_btn = headlights_on ? make_color(64, 202, 186, 255) : make_color(58, 64, 74, 255);
    Color wip_btn = is_wet ? make_color(94, 172, 232, 255) : make_color(58, 64, 74, 255);
    DrawCube((Vector3){ -0.055f, 0.032f, -0.02f }, 0.054f, 0.018f, 0.064f, door_btn);
    DrawCube((Vector3){ -0.130f, 0.032f, -0.02f }, 0.042f, 0.016f, 0.054f, head_btn);
    DrawCube((Vector3){ -0.190f, 0.032f, -0.02f }, 0.042f, 0.016f, 0.054f, wip_btn);
    rlPopMatrix();

    // Left-side pneumatic handbrake lever
    DrawCube((Vector3){ 1.12f, 1.62f, 5.04f }, 0.14f, 0.12f, 0.32f, make_color(34, 37, 42, 255));
    rlPushMatrix();
    rlTranslatef(1.12f, 1.68f, 5.04f);
    rlRotatef(handbrake ? -32.0f : 12.0f, 1.0f, 0.0f, 0.0f);
    DrawCylinderEx((Vector3){ 0.0f, 0.0f, 0.0f }, (Vector3){ 0.0f, 0.14f, 0.0f }, 0.014f, 0.014f, 8, make_color(28, 30, 35, 255));
    DrawCylinderEx((Vector3){ 0.0f, 0.13f, 0.0f }, (Vector3){ 0.0f, 0.175f, 0.0f }, 0.022f, 0.020f, 8,
                   handbrake ? make_color(220, 56, 52, 255) : make_color(64, 68, 76, 255));
    rlPopMatrix();

    // Left & right A-pillars + top windshield header + sun visor
    DrawCube((Vector3){ 1.24f, 2.25f, 5.45f }, 0.11f, 1.68f, 0.14f, make_color(30, 33, 38, 255));
    DrawCube((Vector3){ -1.24f, 2.25f, 5.45f }, 0.11f, 1.68f, 0.14f, make_color(30, 33, 38, 255));
    DrawCube((Vector3){ 0.0f, 3.06f, 5.42f }, 2.58f, 0.24f, 0.24f, make_color(36, 40, 46, 255));
    // Tinted sun visor strip
    DrawCube((Vector3){ 0.72f, 2.86f, 5.30f }, 0.92f, 0.14f, 0.03f, make_color(22, 26, 32, 220));

    // Cabin ceiling & side window sills (so looking left/right shows real bus interior)
    DrawCube((Vector3){ 0.0f, 3.16f, 3.40f }, 2.50f, 0.08f, 4.20f, make_color(210, 212, 216, 255));
    DrawCube((Vector3){ 1.26f, 1.38f, 4.20f }, 0.08f, 0.55f, 2.40f, make_color(48, 52, 58, 255));
    DrawCube((Vector3){ -1.26f, 1.38f, 3.60f }, 0.08f, 0.55f, 1.20f, make_color(48, 52, 58, 255));

    // Folding 2-leaf right front passenger door (-X side)
    float leaf_ang = door_anim * 82.0f;
    rlPushMatrix();
    rlTranslatef(-1.24f, 1.95f, 5.18f);
    rlRotatef(-leaf_ang, 0.0f, 1.0f, 0.0f);
    DrawCube((Vector3){ 0.0f, 0.0f, -0.22f }, 0.05f, 1.95f, 0.42f, make_color(238, 192, 28, 255));
    DrawCube((Vector3){ 0.0f, 0.22f, -0.22f }, 0.06f, 1.15f, 0.32f, make_color(110, 145, 170, 150));
    rlPopMatrix();

    rlPushMatrix();
    rlTranslatef(-1.24f, 1.95f, 4.30f);
    rlRotatef(leaf_ang, 0.0f, 1.0f, 0.0f);
    DrawCube((Vector3){ 0.0f, 0.0f, 0.22f }, 0.05f, 1.95f, 0.42f, make_color(238, 192, 28, 255));
    DrawCube((Vector3){ 0.0f, 0.22f, 0.22f }, 0.06f, 1.15f, 0.32f, make_color(110, 145, 170, 150));
    rlPopMatrix();

    // Yellow handrail & Istanbulkart / Akbil validator near right front door (-X side)
    DrawCylinderEx((Vector3){ -0.68f, 1.0f, 4.82f }, (Vector3){ -0.68f, 2.95f, 4.82f }, 0.025f, 0.025f, 8, make_color(240, 192, 24, 255));
    DrawCube((Vector3){ -0.76f, 1.62f, 4.82f }, 0.16f, 0.24f, 0.14f, make_color(242, 190, 22, 255));
    Color ak_col = (akbil_flash > 0.05f) ? make_color(45, 255, 110, 255) : make_color(60, 195, 225, 255);
    DrawCube((Vector3){ -0.76f, 1.66f, 4.74f }, 0.10f, 0.08f, 0.02f, ak_col);

    // Left & Right exterior wing mirrors visible from driver seat
    // Left mirror (+X)
    DrawCylinderEx((Vector3){ 1.26f, 2.42f, 5.42f }, (Vector3){ 1.48f, 2.34f, 5.52f }, 0.022f, 0.022f, 6, make_color(28, 30, 34, 255));
    DrawCube((Vector3){ 1.50f, 2.18f, 5.54f }, 0.10f, 0.42f, 0.20f, make_color(26, 28, 32, 255));
    DrawCube((Vector3){ 1.50f, 2.18f, 5.43f }, 0.08f, 0.36f, 0.02f, make_color(145, 165, 182, 255));
    // Right mirror (-X, extended forward arm typical of city buses)
    DrawCylinderEx((Vector3){ -1.26f, 2.48f, 5.44f }, (Vector3){ -1.52f, 2.36f, 5.72f }, 0.022f, 0.022f, 6, make_color(28, 30, 34, 255));
    DrawCube((Vector3){ -1.54f, 2.20f, 5.74f }, 0.10f, 0.42f, 0.20f, make_color(26, 28, 32, 255));
    DrawCube((Vector3){ -1.54f, 2.20f, 5.63f }, 0.08f, 0.36f, 0.02f, make_color(145, 165, 182, 255));

    // Animated steering column & smooth torus bus steering wheel (clear of dash)
    rlPushMatrix();
    rlTranslatef(0.76f, 1.70f, 4.90f);
    rlRotatef(48.0f, 1.0f, 0.0f, 0.0f);
    DrawCylinderEx((Vector3){ 0.0f, 0.0f, 0.02f }, (Vector3){ 0.0f, 0.0f, 0.40f }, 0.042f, 0.056f, 12, make_color(28, 31, 36, 255));
    rlRotatef(-steer_wheel_deg, 0.0f, 0.0f, 1.0f);
    // Center horn pad with IETT yellow trim ring
    DrawCylinderEx((Vector3){ 0.0f, 0.0f, -0.020f }, (Vector3){ 0.0f, 0.0f, 0.026f }, 0.082f, 0.084f, 16, make_color(34, 37, 43, 255));
    DrawCylinderEx((Vector3){ 0.0f, 0.0f, -0.023f }, (Vector3){ 0.0f, 0.0f, -0.017f }, 0.060f, 0.060f, 16, make_color(240, 192, 30, 255));
    DrawCylinderEx((Vector3){ 0.0f, 0.0f, -0.026f }, (Vector3){ 0.0f, 0.0f, -0.019f }, 0.050f, 0.050f, 16, make_color(24, 26, 32, 255));
    // 3 sleek spokes sized to 0.230m rim
    DrawCube((Vector3){ -0.120f, 0.0f, 0.0f }, 0.205f, 0.032f, 0.022f, make_color(44, 48, 55, 255));
    DrawCube((Vector3){ +0.120f, 0.0f, 0.0f }, 0.205f, 0.032f, 0.022f, make_color(44, 48, 55, 255));
    DrawCube((Vector3){ 0.0f, -0.120f, 0.0f }, 0.034f, 0.205f, 0.022f, make_color(44, 48, 55, 255));
    // Smooth shaded 3D torus rim with top-center yellow stripe
    draw_torus_rim(0.230f, 0.020f, 44, 10);
    rlPopMatrix();

    // Animated windshield wipers
    float sweep = 0.5f - 0.5f * cosf(wiper_phase);
    float w_ang = -0.25f + sweep * 1.45f;
    float w_len = 0.88f;
    // Left wiper pivot
    Vector3 lp0 = { 0.85f, 1.76f, 5.56f };
    Vector3 lp1 = { 0.85f - sinf(w_ang) * w_len, 1.76f + cosf(w_ang) * w_len, 5.56f };
    DrawCylinderEx(lp0, lp1, 0.015f, 0.012f, 6, make_color(20, 22, 26, 255));
    // Right wiper pivot
    Vector3 rp0 = { -0.25f, 1.76f, 5.56f };
    Vector3 rp1 = { -0.25f - sinf(w_ang) * w_len, 1.76f + cosf(w_ang) * w_len, 5.56f };
    DrawCylinderEx(rp0, rp1, 0.015f, 0.012f, 6, make_color(20, 22, 26, 255));

    // Subtle windshield rain streaks when wet
    if (is_wet) {
        for (int i = 0; i < 18; i++) {
            float rx = -1.05f + (float)((i * 37) % 210) / 100.0f;
            float ry = 1.82f + fmodf((float)i * 0.23f - (float)sim_time * 0.45f + 10.0f, 1.10f);
            DrawLine3D((Vector3){ rx, ry, 5.53f }, (Vector3){ rx - 0.02f, ry - 0.07f, 5.53f }, make_color(200, 220, 240, 110));
        }
    }

    rlPopMatrix();
}

bool rl_file_exists(const uint8_t *path_ptr, size_t path_len) {
    char path[512];
    copy_cstr(path_ptr, path_len, path, sizeof(path));
    return FileExists(path);
}

int32_t rl_load_model(const uint8_t *path_ptr, size_t path_len) {
    char path[512];
    copy_cstr(path_ptr, path_len, path, sizeof(path));
    if (!FileExists(path)) return -1;
    for (int i = 0; i < MAX_MODELS; i++) {
        if (!g_model_used[i]) {
            Model m = LoadModel(path);
            if (m.meshCount <= 0) {
                UnloadModel(m);
                return -1;
            }
            g_models[i] = m;
            g_model_used[i] = true;
            return (int32_t)i;
        }
    }
    return -1;
}

void rl_draw_model_oriented(int32_t handle, float x, float y, float z, float yaw_deg, float pitch_deg, float scale) {
    if (handle < 0 || handle >= MAX_MODELS || !g_model_used[handle]) return;
    rlPushMatrix();
    rlTranslatef(x, y, z);
    rlRotatef(yaw_deg, 0.0f, 1.0f, 0.0f);
    rlRotatef(-pitch_deg, 1.0f, 0.0f, 0.0f);
    DrawModel(g_models[handle], (Vector3){ 0.0f, 0.0f, 0.0f }, scale, WHITE);
    rlPopMatrix();
}

void rl_unload_model(int32_t handle) {
    if (handle >= 0 && handle < MAX_MODELS && g_model_used[handle]) {
        UnloadModel(g_models[handle]);
        g_model_used[handle] = false;
    }
}

void rl_init_audio(void) {
    if (!g_audio_ready) {
        InitAudioDevice();
        g_audio_ready = IsAudioDeviceReady();
    }
}

void rl_close_audio(void) {
    if (g_audio_ready) {
        if (g_engine_loaded) {
            UnloadMusicStream(g_engine_music);
            g_engine_loaded = false;
        }
        for (int i = 0; i < MAX_SOUNDS; i++) {
            if (g_sound_used[i]) {
                UnloadSound(g_sounds[i]);
                g_sound_used[i] = false;
            }
        }
        CloseAudioDevice();
        g_audio_ready = false;
    }
}

bool rl_init_engine_sound(const uint8_t *path_ptr, size_t path_len) {
    if (!g_audio_ready) return false;
    char path[512];
    copy_cstr(path_ptr, path_len, path, sizeof(path));
    if (!FileExists(path)) return false;
    if (g_engine_loaded) {
        UnloadMusicStream(g_engine_music);
        g_engine_loaded = false;
    }
    SetAudioStreamBufferSizeDefault(8192);
    g_engine_music = LoadMusicStream(path);
    if (g_engine_music.frameCount == 0) {
        return false;
    }
    g_engine_music.looping = true;
    g_engine_cur_pitch = 0.85f;
    g_engine_last_pitch = 0.85f;
    g_engine_last_vol = 0.30f;
    SetMusicVolume(g_engine_music, g_engine_last_vol);
    SetMusicPitch(g_engine_music, g_engine_last_pitch);
    PlayMusicStream(g_engine_music);
    g_engine_loaded = true;
    return true;
}

void rl_update_engine_sound(float pitch, float volume) {
    if (!g_audio_ready || !g_engine_loaded) return;
    UpdateMusicStream(g_engine_music);
    if (!IsMusicStreamPlaying(g_engine_music)) {
        PlayMusicStream(g_engine_music);
    }

    float target_pitch = fmaxf(0.55f, fminf(2.0f, pitch));
    float target_vol = fmaxf(0.0f, fminf(1.0f, volume));

    g_engine_cur_pitch += (target_pitch - g_engine_cur_pitch) * 0.22f;
    if (fabsf(g_engine_cur_pitch - g_engine_last_pitch) >= 0.015f) {
        g_engine_last_pitch = g_engine_cur_pitch;
        SetMusicPitch(g_engine_music, g_engine_cur_pitch);
    }
    if (fabsf(target_vol - g_engine_last_vol) >= 0.01f) {
        g_engine_last_vol = target_vol;
        SetMusicVolume(g_engine_music, target_vol);
    }
}

int32_t rl_load_sound(const uint8_t *path_ptr, size_t path_len) {
    if (!g_audio_ready) return -1;
    char path[512];
    copy_cstr(path_ptr, path_len, path, sizeof(path));
    if (!FileExists(path)) return -1;
    for (int i = 0; i < MAX_SOUNDS; i++) {
        if (!g_sound_used[i]) {
            Sound s = LoadSound(path);
            if (s.frameCount == 0) {
                return -1;
            }
            g_sounds[i] = s;
            g_sound_used[i] = true;
            return (int32_t)i;
        }
    }
    return -1;
}

int32_t rl_gen_horn_sound(void) {
    if (!g_audio_ready) return -1;
    int slot = -1;
    for (int i = 0; i < MAX_SOUNDS; i++) {
        if (!g_sound_used[i]) {
            slot = i;
            break;
        }
    }
    if (slot < 0) return -1;

    const unsigned int sample_rate = 44100;
    const unsigned int frames = (unsigned int)(sample_rate * 0.45f);
    int16_t *samples = (int16_t *)malloc((size_t)frames * sizeof(int16_t));
    if (!samples) return -1;

    for (unsigned int i = 0; i < frames; i++) {
        float t = (float)i / (float)sample_rate;
        float env = 1.0f;
        if (t < 0.02f) env = t / 0.02f;
        else if (t > 0.35f) env = (0.45f - t) / 0.10f;
        if (env < 0.0f) env = 0.0f;
        // Dual-tone bus air horn (392 Hz + 493 Hz + slight harmonic)
        float sig = 0.48f * sinf(2.0f * 3.14159265f * 392.0f * t)
                  + 0.42f * sinf(2.0f * 3.14159265f * 493.88f * t)
                  + 0.10f * sinf(2.0f * 3.14159265f * 784.0f * t);
        samples[i] = (int16_t)(sig * env * 14000.0f);
    }

    Wave w = { 0 };
    w.frameCount = frames;
    w.sampleRate = sample_rate;
    w.sampleSize = 16;
    w.channels = 1;
    w.data = samples;

    g_sounds[slot] = LoadSoundFromWave(w);
    g_sound_used[slot] = true;
    free(samples);
    return (int32_t)slot;
}

static int32_t register_wave_samples(int16_t *samples, unsigned int frames, unsigned int sample_rate) {
    int slot = -1;
    for (int i = 0; i < MAX_SOUNDS; i++) {
        if (!g_sound_used[i]) {
            slot = i;
            break;
        }
    }
    if (slot < 0) {
        free(samples);
        return -1;
    }
    Wave w = { 0 };
    w.frameCount = frames;
    w.sampleRate = sample_rate;
    w.sampleSize = 16;
    w.channels = 1;
    w.data = samples;
    g_sounds[slot] = LoadSoundFromWave(w);
    g_sound_used[slot] = true;
    free(samples);
    return (int32_t)slot;
}

int32_t rl_gen_air_brake_sound(void) {
    if (!g_audio_ready) return -1;
    const unsigned int sr = 44100;
    const unsigned int frames = (unsigned int)(sr * 0.36f);
    int16_t *samples = (int16_t *)malloc((size_t)frames * sizeof(int16_t));
    if (!samples) return -1;
    uint32_t rng = 0x13579BDFu;
    float lp = 0.0f;
    for (unsigned int i = 0; i < frames; i++) {
        float t = (float)i / (float)sr;
        rng = rng * 1664525u + 1013904223u;
        float white = ((float)((int32_t)(rng >> 16) - 32768)) / 32768.0f;
        lp = lp * 0.55f + white * 0.45f;
        float hp = white - lp * 0.65f;
        float env = (t < 0.015f) ? (t / 0.015f) : expf(-(t - 0.015f) * 9.5f);
        samples[i] = (int16_t)(hp * env * 9500.0f);
    }
    return register_wave_samples(samples, frames, sr);
}

int32_t rl_gen_blinker_sound(void) {
    if (!g_audio_ready) return -1;
    const unsigned int sr = 44100;
    const unsigned int frames = (unsigned int)(sr * 0.055f);
    int16_t *samples = (int16_t *)malloc((size_t)frames * sizeof(int16_t));
    if (!samples) return -1;
    for (unsigned int i = 0; i < frames; i++) {
        float t = (float)i / (float)sr;
        float env = expf(-t * 95.0f);
        float sig = sinf(2.0f * 3.14159265f * 1350.0f * t) * 0.7f + sinf(2.0f * 3.14159265f * 680.0f * t) * 0.3f;
        samples[i] = (int16_t)(sig * env * 7200.0f);
    }
    return register_wave_samples(samples, frames, sr);
}

int32_t rl_gen_thud_sound(void) {
    if (!g_audio_ready) return -1;
    const unsigned int sr = 44100;
    const unsigned int frames = (unsigned int)(sr * 0.25f);
    int16_t *samples = (int16_t *)malloc((size_t)frames * sizeof(int16_t));
    if (!samples) return -1;
    for (unsigned int i = 0; i < frames; i++) {
        float t = (float)i / (float)sr;
        float freq = 82.0f - t * 140.0f;
        if (freq < 38.0f) freq = 38.0f;
        float env = expf(-t * 14.0f);
        float sig = sinf(2.0f * 3.14159265f * freq * t);
        samples[i] = (int16_t)(sig * env * 16500.0f);
    }
    return register_wave_samples(samples, frames, sr);
}

void rl_play_sound(int32_t handle) {
    if (!g_audio_ready) return;
    if (handle >= 0 && handle < MAX_SOUNDS && g_sound_used[handle]) {
        PlaySound(g_sounds[handle]);
    }
}

bool rl_is_sound_playing(int32_t handle) {
    if (!g_audio_ready) return false;
    if (handle >= 0 && handle < MAX_SOUNDS && g_sound_used[handle]) {
        return IsSoundPlaying(g_sounds[handle]);
    }
    return false;
}

void rl_draw_rect(int32_t x, int32_t y, int32_t w, int32_t h, uint8_t r, uint8_t g, uint8_t b, uint8_t a) {
    DrawRectangle((int)x, (int)y, (int)w, (int)h, make_color(r, g, b, a));
}

void rl_draw_rect_lines(int32_t x, int32_t y, int32_t w, int32_t h, uint8_t r, uint8_t g, uint8_t b, uint8_t a) {
    DrawRectangleLines((int)x, (int)y, (int)w, (int)h, make_color(r, g, b, a));
}

void rl_draw_line2d(int32_t x1, int32_t y1, int32_t x2, int32_t y2, uint8_t r, uint8_t g, uint8_t b, uint8_t a) {
    DrawLine((int)x1, (int)y1, (int)x2, (int)y2, make_color(r, g, b, a));
}

void rl_draw_text(const uint8_t *ptr, size_t len, int32_t x, int32_t y, int32_t font_size, uint8_t r, uint8_t g, uint8_t b, uint8_t a) {
    char buf[512];
    copy_cstr(ptr, len, buf, sizeof(buf));
    DrawText(buf, (int)x, (int)y, (int)font_size, make_color(r, g, b, a));
}

void rl_take_screenshot(const uint8_t *path_ptr, size_t path_len) {
    char path[512];
    copy_cstr(path_ptr, path_len, path, sizeof(path));
    TakeScreenshot(path);
}

void rl_draw_terrain_quad(
    float x0, float z0, float x1, float z1,
    float y00, float y10, float y11, float y01,
    int32_t land_type, bool is_wet
) {
    uint8_t br, bg, bb;
    if (land_type == 2) {
        br = 26; bg = 74; bb = 104;
    } else if (land_type == 1) {
        br = is_wet ? 50 : 68;
        bg = is_wet ? 88 : 114;
        bb = is_wet ? 46 : 60;
    } else {
        br = is_wet ? 70 : 94;
        bg = is_wet ? 80 : 104;
        bb = is_wet ? 66 : 86;
    }

    float dx = x1 - x0;
    float dz = z1 - z0;
    float nx = (dx > 0.01f) ? (((y00 - y10) + (y01 - y11)) * 0.5f / dx) : 0.0f;
    float nz = (dz > 0.01f) ? (((y00 - y01) + (y10 - y11)) * 0.5f / dz) : 0.0f;
    float ny = 1.0f;
    float nlen = sqrtf(nx * nx + ny * ny + nz * nz);
    if (nlen > 0.001f) { nx /= nlen; ny /= nlen; nz /= nlen; }

    float sun_dot = nx * 0.48f + ny * 0.78f + nz * 0.40f;
    float shade = 0.74f + 0.34f * fmaxf(-0.35f, fminf(1.0f, sun_dot));

    float cx = 0.5f * (x0 + x1);
    float cz = 0.5f * (z0 + z1);
    float cy = 0.25f * (y00 + y10 + y11 + y01);
    uint8_t ar, ag, ab;
    apply_atmo_color(
        cx, cy, cz,
        clamp_u8((float)br * shade),
        clamp_u8((float)bg * shade),
        clamp_u8((float)bb * shade),
        &ar, &ag, &ab
    );

    rlBegin(RL_TRIANGLES);
    rlColor4ub(ar, ag, ab, 255);
    rlNormal3f(nx, ny, nz);
    rlVertex3f(x0, y00, z0);
    rlVertex3f(x0, y01, z1);
    rlVertex3f(x1, y11, z1);

    rlVertex3f(x0, y00, z0);
    rlVertex3f(x1, y11, z1);
    rlVertex3f(x1, y10, z0);
    rlEnd();
}

void rl_draw_tri3d(
    float x1, float y1, float z1,
    float x2, float y2, float z2,
    float x3, float y3, float z3,
    uint8_t r, uint8_t g, uint8_t b, uint8_t a
) {
    float cx = (x1 + x2 + x3) / 3.0f;
    float cy = (y1 + y2 + y3) / 3.0f;
    float cz = (z1 + z2 + z3) / 3.0f;
    uint8_t ar, ag, ab;
    apply_atmo_color(cx, cy, cz, r, g, b, &ar, &ag, &ab);

    rlDisableBackfaceCulling();
    rlBegin(RL_TRIANGLES);
    rlColor4ub(ar, ag, ab, a);
    rlNormal3f(0.0f, 1.0f, 0.0f);
    rlVertex3f(x1, y1, z1);
    rlVertex3f(x2, y2, z2);
    rlVertex3f(x3, y3, z3);
    rlEnd();
    rlEnableBackfaceCulling();
}

void rl_draw_water_tri(
    float x1, float z1,
    float x2, float z2,
    float x3, float z3,
    float water_y, double sim_time
) {
    float cx = (x1 + x2 + x3) / 3.0f;
    float cz = (z1 + z2 + z3) / 3.0f;
    float shimmer = 0.92f + 0.08f * sinf((float)sim_time * 1.6f + cx * 0.03f + cz * 0.03f);
    uint8_t ar, ag, ab;
    apply_atmo_color(
        cx, water_y, cz,
        clamp_u8(24.0f * shimmer),
        clamp_u8(84.0f * shimmer),
        clamp_u8(118.0f * shimmer),
        &ar, &ag, &ab
    );
    rlDisableBackfaceCulling();
    rlBegin(RL_TRIANGLES);
    rlColor4ub(ar, ag, ab, 245);
    rlNormal3f(0.0f, 1.0f, 0.0f);
    rlVertex3f(x1, water_y, z1);
    rlVertex3f(x2, water_y, z2);
    rlVertex3f(x3, water_y, z3);
    rlEnd();
    rlEnableBackfaceCulling();
}

static void draw_wall_band_quad(
    float x1, float z1, float x2, float z2,
    float y0, float y1,
    float nx, float nz,
    uint8_t r, uint8_t g, uint8_t b,
    bool lit_window
) {
    float mx = 0.5f * (x1 + x2);
    float mz = 0.5f * (z1 + z2);
    float my = 0.5f * (y0 + y1);
    uint8_t ar, ag, ab;
    if (lit_window) {
        apply_fog_only(mx, mz, r, g, b, &ar, &ag, &ab);
    } else {
        apply_atmo_color(mx, my, mz, r, g, b, &ar, &ag, &ab);
    }
    rlBegin(RL_QUADS);
    rlColor4ub(ar, ag, ab, 255);
    rlNormal3f(nx, 0.0f, nz);
    rlVertex3f(x1, y0, z1);
    rlVertex3f(x1, y1, z1);
    rlVertex3f(x2, y1, z2);
    rlVertex3f(x2, y0, z2);
    rlEnd();
}

void rl_draw_building_wall(
    float x1, float z1, float x2, float z2,
    float base_y, float height,
    int32_t kind, int32_t color_idx, int32_t seed
) {
    float dx = x2 - x1;
    float dz = z2 - z1;
    float elen = sqrtf(dx * dx + dz * dz);
    if (elen < 0.05f) return;
    float nx = dz / elen;
    float nz = -dx / elen;
    float shade = 0.72f + 0.28f * fmaxf(-0.45f, nx * 0.52f + nz * 0.68f);

    float y_bot = base_y - 4.0f;
    float y_top = base_y + height;

    if (kind == 2) {
        // Skyscraper glass curtain wall with floor mullion bands
        uint8_t gr = (color_idx == 0) ? 58 : ((color_idx == 1) ? 70 : 48);
        uint8_t gg = (color_idx == 0) ? 84 : ((color_idx == 1) ? 94 : 72);
        uint8_t gb = (color_idx == 0) ? 116 : ((color_idx == 1) ? 112 : 98);
        float band_h = 4.2f;
        float cur = y_bot;
        int floor_i = 0;
        while (cur < y_top - 0.1f) {
            float nxt = fminf(y_top, cur + band_h);
            bool is_mullion = (cur >= base_y) && ((floor_i % 2) == 1) && (nxt - cur > 1.2f);
            bool lit = is_mullion && (g_night_factor > 0.25f) && (((seed + floor_i + color_idx) % 2) == 0);
            if (lit) {
                draw_wall_band_quad(x1, z1, x2, z2, cur, nxt, nx, nz, 232, 204, 138, true);
            } else if (is_mullion) {
                draw_wall_band_quad(
                    x1, z1, x2, z2, cur, nxt, nx, nz,
                    clamp_u8((float)(gr + 34) * shade),
                    clamp_u8((float)(gg + 34) * shade),
                    clamp_u8((float)(gb + 32) * shade),
                    false
                );
            } else {
                draw_wall_band_quad(
                    x1, z1, x2, z2, cur, nxt, nx, nz,
                    clamp_u8((float)gr * shade),
                    clamp_u8((float)gg * shade),
                    clamp_u8((float)gb * shade),
                    false
                );
            }
            cur = nxt;
            floor_i++;
        }
        return;
    }

    if (kind == 1) {
        // Mosque limestone wall + subtle window band
        float mid_lo = base_y + height * 0.40f;
        float mid_hi = base_y + height * 0.62f;
        draw_wall_band_quad(x1, z1, x2, z2, y_bot, mid_lo, nx, nz, clamp_u8(232.0f * shade), clamp_u8(222.0f * shade), clamp_u8(202.0f * shade), false);
        draw_wall_band_quad(x1, z1, x2, z2, mid_lo, mid_hi, nx, nz, clamp_u8(62.0f * shade), clamp_u8(74.0f * shade), clamp_u8(88.0f * shade), false);
        draw_wall_band_quad(x1, z1, x2, z2, mid_hi, y_top, nx, nz, clamp_u8(232.0f * shade), clamp_u8(222.0f * shade), clamp_u8(202.0f * shade), false);
        return;
    }

    // Standard Istanbul apartment / commercial / historic building
    uint8_t fr = 236, fg = 226, fb = 204;
    if (kind == 3) {
        fr = 186; fg = 194; fb = 204;
    } else if (kind == 4) {
        fr = 206; fg = 184; fb = 154;
    } else {
        switch (color_idx % 4) {
            case 0: fr = 238; fg = 228; fb = 206; break;
            case 1: fr = 240; fg = 222; fb = 172; break;
            case 2: fr = 226; fg = 176; fb = 154; break;
            default: fr = 202; fg = 206; fb = 212; break;
        }
    }

    float gf_top = base_y + fminf(3.4f, height * 0.30f);
    // Skirt + dark ground-floor shopfront band
    draw_wall_band_quad(x1, z1, x2, z2, y_bot, gf_top, nx, nz, clamp_u8(68.0f * shade), clamp_u8(74.0f * shade), clamp_u8(84.0f * shade), false);

    // Partition upper wall into alternating plaster & window bands (zero Z-fighting)
    float cur = gf_top;
    int fl = 0;
    while (cur < y_top - 0.1f && fl < 10) {
        float win_lo = fminf(y_top, cur + 1.0f);
        float win_hi = fminf(y_top, win_lo + 1.15f);
        float slab_hi = fminf(y_top, cur + 3.15f);
        if (win_lo > cur + 0.05f) {
            draw_wall_band_quad(x1, z1, x2, z2, cur, win_lo, nx, nz, clamp_u8((float)fr * shade), clamp_u8((float)fg * shade), clamp_u8((float)fb * shade), false);
        }
        if (win_hi > win_lo + 0.05f) {
            int lit_mod = (g_night_factor > 0.35f) ? 2 : 5;
            bool warm_lit = ((seed + fl * 5) % lit_mod) == 0;
            if (warm_lit) {
                draw_wall_band_quad(x1, z1, x2, z2, win_lo, win_hi, nx, nz, 236, 198, 118, true);
            } else {
                draw_wall_band_quad(x1, z1, x2, z2, win_lo, win_hi, nx, nz, clamp_u8(48.0f * shade), clamp_u8(60.0f * shade), clamp_u8(76.0f * shade), false);
            }
        }
        if (slab_hi > win_hi + 0.05f) {
            draw_wall_band_quad(x1, z1, x2, z2, win_hi, slab_hi, nx, nz, clamp_u8((float)fr * shade), clamp_u8((float)fg * shade), clamp_u8((float)fb * shade), false);
        }
        cur = slab_hi;
        fl++;
    }
    if (cur < y_top - 0.05f) {
        draw_wall_band_quad(x1, z1, x2, z2, cur, y_top, nx, nz, clamp_u8((float)fr * shade), clamp_u8((float)fg * shade), clamp_u8((float)fb * shade), false);
    }
}

void rl_draw_side_road_seg(
    float x1, float y1, float z1,
    float x2, float y2, float z2,
    float half_width, int32_t road_class, bool is_bridge, bool is_wet
) {
    float dx = x2 - x1;
    float dz = z2 - z1;
    float len = sqrtf(dx * dx + dz * dz);
    if (len < 0.1f) return;
    float rx = -dz / len;
    float rz = dx / len;

    float mx = 0.5f * (x1 + x2);
    float my = 0.5f * (y1 + y2);
    float mz = 0.5f * (z1 + z2);
    uint8_t ar, ag, ab;
    uint8_t base_a = is_wet ? 38 : (road_class <= 1 ? 58 : 66);
    apply_atmo_color(mx, my, mz, base_a, base_a + 3, base_a + 8, &ar, &ag, &ab);

    float ay = 0.05f;
    draw_road_strip_xz(x1, y1, z1, x2, y2, z2, rx, rz, -half_width, half_width, ay, ay, ar, ag, ab);

    if (road_class <= 1) {
        uint8_t lr, lg, lb;
        apply_atmo_color(mx, my, mz, 212, 186, 62, &lr, &lg, &lb);
        draw_road_strip_xz(x1, y1, z1, x2, y2, z2, rx, rz, -0.10f, 0.10f, ay + 0.02f, ay + 0.02f, lr, lg, lb);
    }

    if (is_bridge) {
        uint8_t cr, cg, cb;
        apply_atmo_color(mx, my, mz, 168, 170, 176, &cr, &cg, &cb);
        // Sleek concrete bridge parapet & deck fascia
        draw_road_strip_xz(x1, y1, z1, x2, y2, z2, rx, rz, -half_width - 0.30f, -half_width, 0.48f, 0.48f, cr, cg, cb);
        draw_road_strip_xz(x1, y1, z1, x2, y2, z2, rx, rz, half_width, half_width + 0.30f, 0.48f, 0.48f, cr, cg, cb);
        draw_wall_band_quad(
            x1 - rx * (half_width + 0.30f), z1 - rz * (half_width + 0.30f),
            x2 - rx * (half_width + 0.30f), z2 - rz * (half_width + 0.30f),
            my - 1.3f, my + 0.48f, -rx, -rz, 142, 144, 150, false
        );
        draw_wall_band_quad(
            x2 + rx * (half_width + 0.30f), z2 + rz * (half_width + 0.30f),
            x1 + rx * (half_width + 0.30f), z1 + rz * (half_width + 0.30f),
            my - 1.3f, my + 0.48f, rx, rz, 142, 144, 150, false
        );
    }
}

void rl_draw_bridge_ribbon_seg(
    float x1, float y1, float z1, float rx1, float rz1,
    float x2, float y2, float z2, float rx2, float rz2,
    float half_width, bool draw_dash, bool is_wet, bool draw_pier
) {
    uint8_t ar = is_wet ? 36 : 56;
    uint8_t ag = is_wet ? 39 : 59;
    uint8_t ab = is_wet ? 45 : 65;

    uint8_t yr = 216, yg = 172, yb = 34;
    uint8_t wr = draw_dash ? 222 : ar;
    uint8_t wg = draw_dash ? 225 : ag;
    uint8_t wb = draw_dash ? 228 : ab;

    float lane_mid = half_width * 0.5f;
    float d_lo = lane_mid - 0.11f;
    float d_hi = lane_mid + 0.11f;
    float ay = 0.02f;
    float sw_outer = half_width + 2.4f;

    // Sidewalks & concrete bridge parapets (no terrain embankment!)
    uint8_t sr = is_wet ? 114 : 148;
    uint8_t sg = is_wet ? 117 : 150;
    uint8_t sb = is_wet ? 122 : 153;
    draw_ribbon_strip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, -sw_outer - 0.45f, -sw_outer, 1.05f, 1.05f, 178, 180, 184);
    draw_ribbon_strip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, -sw_outer, -half_width - 0.30f, 0.16f, 0.16f, sr, sg, sb);
    draw_ribbon_strip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, -half_width - 0.30f, -half_width, 0.16f, ay, 118, 120, 126);

    draw_ribbon_strip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, -half_width, -d_hi, ay, ay, ar, ag, ab);
    draw_ribbon_strip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, -d_hi, -d_lo, ay, ay, wr, wg, wb);
    draw_ribbon_strip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, -d_lo, -0.22f, ay, ay, ar, ag, ab);

    draw_ribbon_strip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, -0.22f, -0.07f, ay, ay, yr, yg, yb);
    draw_ribbon_strip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, -0.07f,  0.07f, ay, ay, ar, ag, ab);
    draw_ribbon_strip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2,  0.07f,  0.22f, ay, ay, yr, yg, yb);

    draw_ribbon_strip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2,  0.22f,  d_lo, ay, ay, ar, ag, ab);
    draw_ribbon_strip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2,  d_lo,  d_hi, ay, ay, wr, wg, wb);
    draw_ribbon_strip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2,  d_hi,  half_width, ay, ay, ar, ag, ab);

    draw_ribbon_strip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, half_width, half_width + 0.30f, ay, 0.16f, 118, 120, 126);
    draw_ribbon_strip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, half_width + 0.30f, sw_outer, 0.16f, 0.16f, sr, sg, sb);
    draw_ribbon_strip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, sw_outer, sw_outer + 0.45f, 1.05f, 1.05f, 178, 180, 184);

    // Bridge concrete deck sides
    float my = 0.5f * (y1 + y2);
    float edge_off = sw_outer + 0.45f;
    draw_wall_band_quad(
        x1 - rx1 * edge_off, z1 - rz1 * edge_off,
        x2 - rx2 * edge_off, z2 - rz2 * edge_off,
        my - 2.2f, my + 1.05f, -rx1, -rz1, 152, 154, 160, false
    );
    draw_wall_band_quad(
        x2 + rx2 * edge_off, z2 + rz2 * edge_off,
        x1 + rx1 * edge_off, z1 + rz1 * edge_off,
        my - 2.2f, my + 1.05f, rx1, rz1, 152, 154, 160, false
    );

    if (draw_pier && y1 > 4.0f) {
        float pier_h = y1 - 0.5f;
        draw_shaded_box_raw(x1 - rx1 * 4.5f, pier_h * 0.5f, z1 - rz1 * 4.5f, 2.2f, pier_h, 2.2f, 145, 148, 154);
        draw_shaded_box_raw(x1 + rx1 * 4.5f, pier_h * 0.5f, z1 + rz1 * 4.5f, 2.2f, pier_h, 2.2f, 145, 148, 154);
    }
}

void rl_draw_wall_seg(float x1, float y1, float z1, float x2, float y2, float z2, float height) {
    float dx = x2 - x1;
    float dz = z2 - z1;
    float len = sqrtf(dx * dx + dz * dz);
    if (len < 0.2f) return;
    float mx = 0.5f * (x1 + x2);
    float my = 0.5f * (y1 + y2);
    float mz = 0.5f * (z1 + z2);
    float yaw_deg = atan2f(dx, dz) * 180.0f / 3.14159265f;
    rlPushMatrix();
    rlTranslatef(mx, my - 1.5f, mz);
    rlRotatef(yaw_deg, 0.0f, 1.0f, 0.0f);
    draw_shaded_box_raw(0.0f, height * 0.5f, 0.0f, 3.6f, height, len + 0.4f, 188, 174, 148);
    draw_shaded_box_raw(0.0f, height * 0.35f, 0.0f, 3.74f, 0.75f, len + 0.4f, 152, 84, 64);
    draw_shaded_box_raw(0.0f, height * 0.68f, 0.0f, 3.74f, 0.75f, len + 0.4f, 152, 84, 64);
    rlPopMatrix();
}
