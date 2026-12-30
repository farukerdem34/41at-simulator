#include <math.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#include "raylib.h"
#include "rlgl.h"

#define MAX_MODELS 16
#define MAX_SOUNDS 32

static Model g_models[MAX_MODELS];
static bool g_model_used[MAX_MODELS];

static Sound g_sounds[MAX_SOUNDS];
static bool g_sound_used[MAX_SOUNDS];
static bool g_audio_ready = false;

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

void rl_init_window(int32_t width, int32_t height, const uint8_t *title_ptr, size_t title_len) {
    char title[256];
    copy_cstr(title_ptr, title_len, title, sizeof(title));
    SetConfigFlags(FLAG_MSAA_4X_HINT);
    InitWindow((int)width, (int)height, title);
}

void rl_close_window(void) {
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

void rl_draw_cockpit(
    float cx, float cy, float cz,
    float yaw_deg, float pitch_deg, float roll_deg,
    float steer_wheel_deg, float wiper_phase,
    bool left_sig, bool right_sig, bool doors_open, bool is_wet, double sim_time
) {
    rlPushMatrix();
    rlTranslatef(cx, cy, cz);
    rlRotatef(yaw_deg, 0.0f, 1.0f, 0.0f);
    rlRotatef(-pitch_deg, 1.0f, 0.0f, 0.0f);
    rlRotatef(-roll_deg, 0.0f, 0.0f, 1.0f);

    // Lower front bulkhead & dashboard base
    DrawCube((Vector3){ 0.0f, 1.05f, 5.45f }, 2.48f, 0.78f, 0.45f, make_color(34, 37, 42, 255));
    DrawCube((Vector3){ 0.36f, 1.48f, 5.18f }, 1.65f, 0.24f, 0.62f, make_color(44, 48, 54, 255));
    // Driver instrument binnacle hood (+X is left/driver side)
    DrawCube((Vector3){ 0.76f, 1.64f, 5.16f }, 0.56f, 0.14f, 0.32f, make_color(28, 30, 35, 255));
    // Subtle backlit cluster screen
    DrawCube((Vector3){ 0.76f, 1.56f, 5.01f }, 0.44f, 0.16f, 0.04f, make_color(18, 28, 42, 255));

    bool blink_on = sin(sim_time * 7.5) > 0.0;
    if (left_sig && blink_on) {
        DrawCube((Vector3){ 0.90f, 1.60f, 4.99f }, 0.04f, 0.03f, 0.02f, make_color(45, 225, 95, 255));
    }
    if (right_sig && blink_on) {
        DrawCube((Vector3){ 0.62f, 1.60f, 4.99f }, 0.04f, 0.03f, 0.02f, make_color(45, 225, 95, 255));
    }
    if (doors_open) {
        DrawCube((Vector3){ 0.50f, 1.52f, 4.95f }, 0.05f, 0.04f, 0.03f, make_color(235, 70, 50, 255));
    }

    // Left & right A-pillars + top windshield header + sun visor
    DrawCube((Vector3){ 1.24f, 2.25f, 5.45f }, 0.11f, 1.68f, 0.14f, make_color(30, 33, 38, 255));
    DrawCube((Vector3){ -1.24f, 2.25f, 5.45f }, 0.11f, 1.68f, 0.14f, make_color(30, 33, 38, 255));
    DrawCube((Vector3){ 0.0f, 3.06f, 5.42f }, 2.58f, 0.24f, 0.24f, make_color(36, 40, 46, 255));
    // Tinted sun visor strip
    DrawCube((Vector3){ 0.72f, 2.86f, 5.30f }, 0.92f, 0.14f, 0.03f, make_color(22, 26, 32, 220));

    // Cabin ceiling & side window sills (so looking left/right shows real bus interior)
    DrawCube((Vector3){ 0.0f, 3.16f, 3.40f }, 2.50f, 0.08f, 4.20f, make_color(210, 212, 216, 255));
    DrawCube((Vector3){ 1.26f, 1.38f, 4.20f }, 0.08f, 0.55f, 2.40f, make_color(48, 52, 58, 255));
    DrawCube((Vector3){ -1.26f, 1.38f, 4.20f }, 0.08f, 0.55f, 2.40f, make_color(48, 52, 58, 255));

    // Yellow handrail & Istanbulkart / Akbil validator near right front door (-X side)
    DrawCylinderEx((Vector3){ -0.68f, 1.0f, 4.82f }, (Vector3){ -0.68f, 2.95f, 4.82f }, 0.025f, 0.025f, 8, make_color(240, 192, 24, 255));
    DrawCube((Vector3){ -0.76f, 1.62f, 4.82f }, 0.16f, 0.24f, 0.14f, make_color(242, 190, 22, 255));
    DrawCube((Vector3){ -0.76f, 1.66f, 4.74f }, 0.10f, 0.08f, 0.02f, make_color(60, 195, 225, 255));

    // Left & Right exterior wing mirrors visible from driver seat
    // Left mirror (+X)
    DrawCylinderEx((Vector3){ 1.26f, 2.42f, 5.42f }, (Vector3){ 1.48f, 2.34f, 5.52f }, 0.022f, 0.022f, 6, make_color(28, 30, 34, 255));
    DrawCube((Vector3){ 1.50f, 2.18f, 5.54f }, 0.10f, 0.42f, 0.20f, make_color(26, 28, 32, 255));
    DrawCube((Vector3){ 1.50f, 2.18f, 5.43f }, 0.08f, 0.36f, 0.02f, make_color(145, 165, 182, 255));
    // Right mirror (-X, extended forward arm typical of city buses)
    DrawCylinderEx((Vector3){ -1.26f, 2.48f, 5.44f }, (Vector3){ -1.52f, 2.36f, 5.72f }, 0.022f, 0.022f, 6, make_color(28, 30, 34, 255));
    DrawCube((Vector3){ -1.54f, 2.20f, 5.74f }, 0.10f, 0.42f, 0.20f, make_color(26, 28, 32, 255));
    DrawCube((Vector3){ -1.54f, 2.20f, 5.63f }, 0.08f, 0.36f, 0.02f, make_color(145, 165, 182, 255));

    // Animated steering column & 3D steering wheel
    rlPushMatrix();
    rlTranslatef(0.76f, 1.58f, 4.86f);
    rlRotatef(38.0f, 1.0f, 0.0f, 0.0f);
    DrawCylinderEx((Vector3){ 0.0f, 0.0f, 0.0f }, (Vector3){ 0.0f, 0.0f, 0.26f }, 0.042f, 0.052f, 10, make_color(32, 34, 38, 255));
    rlRotatef(-steer_wheel_deg, 0.0f, 0.0f, 1.0f);
    // Center hub
    DrawCylinderEx((Vector3){ 0.0f, 0.0f, -0.02f }, (Vector3){ 0.0f, 0.0f, 0.03f }, 0.085f, 0.085f, 12, make_color(38, 40, 45, 255));
    // 3 spokes
    DrawCube((Vector3){ -0.11f, 0.0f, 0.0f }, 0.20f, 0.032f, 0.024f, make_color(44, 46, 52, 255));
    DrawCube((Vector3){ 0.11f, 0.0f, 0.0f }, 0.20f, 0.032f, 0.024f, make_color(44, 46, 52, 255));
    DrawCube((Vector3){ 0.0f, -0.11f, 0.0f }, 0.036f, 0.20f, 0.024f, make_color(44, 46, 52, 255));
    // Rim built from 24 segments
    const float rim_r = 0.23f;
    for (int i = 0; i < 24; i++) {
        float a0 = (float)i * (2.0f * 3.14159265f / 24.0f);
        float a1 = (float)(i + 1) * (2.0f * 3.14159265f / 24.0f);
        Vector3 p0 = { cosf(a0) * rim_r, sinf(a0) * rim_r, 0.0f };
        Vector3 p1 = { cosf(a1) * rim_r, sinf(a1) * rim_r, 0.0f };
        DrawCylinderEx(p0, p1, 0.020f, 0.020f, 6, make_color(28, 30, 34, 255));
    }
    rlPopMatrix();

    // Animated windshield wipers
    float sweep = 0.5f - 0.5f * cosf(wiper_phase);
    float w_ang = -0.25f + sweep * 1.45f;
    float w_len = 0.88f;
    // Left wiper pivot
    Vector3 lp0 = { 0.85f, 1.56f, 5.56f };
    Vector3 lp1 = { 0.85f - sinf(w_ang) * w_len, 1.56f + cosf(w_ang) * w_len, 5.56f };
    DrawCylinderEx(lp0, lp1, 0.015f, 0.012f, 6, make_color(20, 22, 26, 255));
    // Right wiper pivot
    Vector3 rp0 = { -0.25f, 1.56f, 5.56f };
    Vector3 rp1 = { -0.25f - sinf(w_ang) * w_len, 1.56f + cosf(w_ang) * w_len, 5.56f };
    DrawCylinderEx(rp0, rp1, 0.015f, 0.012f, 6, make_color(20, 22, 26, 255));

    // Subtle windshield rain streaks when wet
    if (is_wet) {
        for (int i = 0; i < 18; i++) {
            float rx = -1.05f + (float)((i * 37) % 210) / 100.0f;
            float ry = 1.72f + fmodf((float)i * 0.23f - (float)sim_time * 0.45f + 10.0f, 1.15f);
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

void rl_draw_text(const uint8_t *ptr, size_t len, int32_t x, int32_t y, int32_t font_size, uint8_t r, uint8_t g, uint8_t b, uint8_t a) {
    char buf[512];
    copy_cstr(ptr, len, buf, sizeof(buf));
    DrawText(buf, (int)x, (int)y, (int)font_size, make_color(r, g, b, a));
}
