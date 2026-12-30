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
