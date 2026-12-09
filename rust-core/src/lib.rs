use core::f32::consts::PI;
use core::ptr::addr_of_mut;

// ---------------------------------------------------------------------------
// 静态线性内存缓冲：支持 512 并发游标，全程零堆分配、零 GC 压力
// ---------------------------------------------------------------------------

pub const MAX_DISP_BYTES: usize = 320 * 320 * 4;
pub const MAX_CURSORS: usize = 512;
pub const BOID_STRIDE: usize = 12;
pub const CURSOR_IN_STRIDE: usize = 6;
pub const RENDER_OUT_STRIDE: usize = 6;
pub const MAX_RIPPLES: usize = 64;
pub const MAX_BOXES: usize = 512;
pub const BOX_IN_STRIDE: usize = 3;
pub const MAX_BOX_OUT: usize = 16;

const GRID_DIM: usize = 64;
const GRID_BUCKETS: usize = GRID_DIM * GRID_DIM;
const CELL_SIZE: f32 = 96.0;

static mut DISP_BUF: [u8; MAX_DISP_BYTES] = [0u8; MAX_DISP_BYTES];
static mut BOIDS_BUF: [f32; MAX_CURSORS * BOID_STRIDE] = [0.0f32; MAX_CURSORS * BOID_STRIDE];
static mut WANT_BUF: [f32; MAX_CURSORS * 2] = [0.0f32; MAX_CURSORS * 2];
static mut GRID_HEAD: [i32; GRID_BUCKETS] = [-1i32; GRID_BUCKETS];
static mut GRID_NEXT: [i32; MAX_CURSORS] = [-1i32; MAX_CURSORS];
static mut CURSOR_IN_BUF: [f32; MAX_CURSORS * CURSOR_IN_STRIDE] = [0.0f32; MAX_CURSORS * CURSOR_IN_STRIDE];
static mut RENDER_OUT_BUF: [f32; MAX_CURSORS * RENDER_OUT_STRIDE] = [0.0f32; MAX_CURSORS * RENDER_OUT_STRIDE];
static mut RIPPLES_STATE: [f32; MAX_RIPPLES * 3] = [-1.0f32; MAX_RIPPLES * 3];
static mut RIPPLES_OUT: [f32; MAX_RIPPLES * 4] = [0.0f32; MAX_RIPPLES * 4];
static mut RIPPLE_WRITE_IDX: usize = 0;
static mut BOX_IN_BUF: [f32; MAX_BOXES * BOX_IN_STRIDE] = [0.0f32; MAX_BOXES * BOX_IN_STRIDE];
static mut BOX_OUT_BUF: [u32; MAX_BOX_OUT] = [0u32; MAX_BOX_OUT];

#[no_mangle]
pub extern "C" fn get_disp_buf_ptr() -> *mut u8 {
    unsafe { (*addr_of_mut!(DISP_BUF)).as_mut_ptr() }
}

#[no_mangle]
pub extern "C" fn get_boids_buf_ptr() -> *mut f32 {
    unsafe { (*addr_of_mut!(BOIDS_BUF)).as_mut_ptr() }
}

#[no_mangle]
pub extern "C" fn get_cursor_in_ptr() -> *mut f32 {
    unsafe { (*addr_of_mut!(CURSOR_IN_BUF)).as_mut_ptr() }
}

#[no_mangle]
pub extern "C" fn get_render_out_ptr() -> *const f32 {
    unsafe { (*addr_of_mut!(RENDER_OUT_BUF)).as_ptr() }
}

#[no_mangle]
pub extern "C" fn get_ripples_out_ptr() -> *const f32 {
    unsafe { (*addr_of_mut!(RIPPLES_OUT)).as_ptr() }
}

#[no_mangle]
pub extern "C" fn get_box_in_ptr() -> *mut f32 {
    unsafe { (*addr_of_mut!(BOX_IN_BUF)).as_mut_ptr() }
}

#[no_mangle]
pub extern "C" fn get_box_out_ptr() -> *mut u32 {
    unsafe { (*addr_of_mut!(BOX_OUT_BUF)).as_mut_ptr() }
}

// ---------------------------------------------------------------------------
// 工具数学函数
// ---------------------------------------------------------------------------

#[inline(always)]
fn clamp_f(v: f32, lo: f32, hi: f32) -> f32 {
    if v < lo {
        lo
    } else if v > hi {
        hi
    } else {
        v
    }
}

#[inline(always)]
fn rem_euclid_f32(a: f32, b: f32) -> f32 {
    let r = a % b;
    if r < 0.0 { r + b } else { r }
}

#[inline(always)]
fn smoothstep(edge0: f32, edge1: f32, x: f32) -> f32 {
    let t = clamp_f((x - edge0) / (edge1 - edge0), 0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

#[inline(always)]
fn fast_round_u8(v: f32) -> u8 {
    clamp_f(v, 0.0, 255.0).round() as u8
}

#[inline(always)]
fn wrap_angle_rad(x: f32) -> f32 {
    let two_pi = 2.0 * PI;
    rem_euclid_f32(x + PI, two_pi) - PI
}

#[inline(always)]
fn fast_sin(x: f32) -> f32 {
    let a = wrap_angle_rad(x);
    let b = 4.0 / PI;
    let c = -4.0 / (PI * PI);
    let y = b * a + c * a * a.abs();
    0.225 * (y * y.abs() - y) + y
}

#[inline(always)]
fn fast_cos(x: f32) -> f32 {
    fast_sin(x + 0.5 * PI)
}

#[inline(always)]
fn fast_tanh(x: f32) -> f32 {
    if x > 5.0 { return 1.0; }
    if x < -5.0 { return -1.0; }
    let x2 = x * x;
    let a = x * (135135.0 + x2 * (17325.0 + x2 * (378.0 + x2)));
    let b = 135135.0 + x2 * (62370.0 + x2 * (3150.0 + x2 * 28.0));
    a / b
}

#[inline(always)]
fn fast_atan2(y: f32, x: f32) -> f32 {
    if x == 0.0 && y == 0.0 {
        return 0.0;
    }
    let ax = x.abs();
    let ay = y.abs();
    let a = if ax < ay { ax / (ay + 1e-12) } else { ay / (ax + 1e-12) };
    let s = a * a;
    let mut r = ((-0.0464964749 * s + 0.15931422) * s - 0.327622764) * s * a + a;
    if ay > ax {
        r = 1.57079637 - r;
    }
    if x < 0.0 {
        r = PI - r;
    }
    if y < 0.0 { -r } else { r }
}

// ---------------------------------------------------------------------------
// 1. iOS 26 级厚弯月面 SDF 位移贴图生成器
// ---------------------------------------------------------------------------

#[inline(always)]
fn sd_rounded_rect(x: f32, y: f32, hx: f32, hy: f32, r: f32) -> f32 {
    let cx = x.abs() - (hx - r);
    let cy = y.abs() - (hy - r);
    let ox = if cx > 0.0 { cx } else { 0.0 };
    let oy = if cy > 0.0 { cy } else { 0.0 };
    let outside = (ox * ox + oy * oy).sqrt() - r;
    let m = if cx > cy { cx } else { cy };
    let inside = if m < 0.0 { m } else { 0.0 };
    outside + inside
}

#[inline(always)]
fn grad_sd_rounded_rect(x: f32, y: f32, hx: f32, hy: f32, r: f32) -> (f32, f32) {
    let cx = x.abs() - (hx - r);
    let cy = y.abs() - (hy - r);
    let sx = if x >= 0.0 { 1.0 } else { -1.0 };
    let sy = if y >= 0.0 { 1.0 } else { -1.0 };
    if cx >= 0.0 || cy >= 0.0 {
        let ox = if cx > 0.0 { cx } else { 0.0 };
        let oy = if cy > 0.0 { cy } else { 0.0 };
        let len_sq = ox * ox + oy * oy;
        let len = if len_sq > 1e-12 { len_sq.sqrt() } else { 1.0 };
        return (sx * (ox / len), sy * (oy / len));
    }
    let gx = if cy <= cx { 1.0 } else { 0.0 };
    (sx * gx, sy * (1.0 - gx))
}

#[inline(always)]
fn circle_map_steep(x: f32) -> f32 {
    // 强化圆弧斜率（0.975 截断）：还原图 1–3 中玻璃外倒角宽而饱满的立体折射弯折
    let c = clamp_f(x, 0.0, 0.975);
    let inner = 1.0 - c * c;
    1.0 - if inner > 0.0 { inner.sqrt() } else { 0.0 }
}

#[no_mangle]
pub extern "C" fn generate_displacement_rgba(
    width: u32,
    height: u32,
    radius: f32,
    refraction_height: f32,
    depth_effect: f32,
    edge_magnify: f32,
) -> u32 {
    let total_px = (width as usize).saturating_mul(height as usize);
    let total_bytes = total_px.saturating_mul(4);
    if total_bytes == 0 || total_bytes > MAX_DISP_BYTES {
        return 0;
    }

    let hx = (width as f32) * 0.5;
    let hy = (height as f32) * 0.5;
    let min_half = if hx < hy { hx } else { hy };
    let r = if radius < min_half { radius } else { min_half };
    let grad_r = if r * 1.45 < min_half { r * 1.45 } else { min_half };

    let buf = unsafe { &mut *addr_of_mut!(DISP_BUF) };
    let mut idx = 0usize;

    for py in 0..height {
        let cy = (py as f32) + 0.5 - hy;
        for px in 0..width {
            let cx = (px as f32) + 0.5 - hx;
            let sd = sd_rounded_rect(cx, cy, hx, hy, r);

            if sd >= 0.0 {
                buf[idx] = 128;
                buf[idx + 1] = 128;
                buf[idx + 2] = 128;
                buf[idx + 3] = 255;
                idx += 4;
                continue;
            }

            let inner_dist = -sd;
            let mut vx = 0.0f32;
            let mut vy = 0.0f32;

            if inner_dist < refraction_height {
                let t = 1.0 - inner_dist / refraction_height;
                let outer_feather = smoothstep(0.0, 1.5, inner_dist);
                let inner_feather = smoothstep(0.0, 3.0, refraction_height - inner_dist);
                let curve = circle_map_steep(t);
                let mag = curve * outer_feather * inner_feather;

                let (gx, gy) = grad_sd_rounded_rect(cx, cy, hx, hy, grad_r);
                let c_len_sq = cx * cx + cy * cy;
                let c_len = if c_len_sq > 1e-12 { c_len_sq.sqrt() } else { 1.0 };
                let mut dx = gx + depth_effect * (cx / c_len);
                let mut dy = gy + depth_effect * (cy / c_len);
                let d_len_sq = dx * dx + dy * dy;
                let d_len = if d_len_sq > 1e-12 { d_len_sq.sqrt() } else { 1.0 };
                dx /= d_len;
                dy /= d_len;

                vx = -mag * dx;
                vy = -mag * dy;

                // 微凸透镜边缘放大 Pull：平滑拉近倒角下背景像素
                if edge_magnify > 0.0 {
                    let pull = edge_magnify * (1.0 - smoothstep(0.0, refraction_height, inner_dist)) * outer_feather;
                    vx += -(cx / hx) * pull;
                    vy += -(cy / hy) * pull;
                }
            }

            buf[idx] = fast_round_u8(128.0 + vx * 127.0);
            buf[idx + 1] = fast_round_u8(128.0 + vy * 127.0);
            buf[idx + 2] = 128;
            buf[idx + 3] = 255;
            idx += 4;
        }
    }

    total_bytes as u32
}

// ---------------------------------------------------------------------------
// 2. O(N) 空间哈希网格 Boids 群体动力学（支持 512 并发游标）
// ---------------------------------------------------------------------------

#[no_mangle]
pub extern "C" fn step_boids_flock(
    count: u32,
    dt: f32,
    ox: f32,
    oy: f32,
    time: f32,
    scale: f32,
    has_mouse: u32,
    mx: f32,
    my: f32,
    tvx: f32,
    tvy: f32,
) -> u32 {
    let n = (count as usize).min(MAX_CURSORS);
    if n == 0 || dt <= 0.0 {
        return 0;
    }

    let boids = unsafe { &mut *addr_of_mut!(BOIDS_BUF) };
    let want = unsafe { &mut *addr_of_mut!(WANT_BUF) };
    let head = unsafe { &mut *addr_of_mut!(GRID_HEAD) };
    let next = unsafe { &mut *addr_of_mut!(GRID_NEXT) };

    // 清空空间哈希头表
    for h in head.iter_mut() {
        *h = -1;
    }

    let big_r = 135.0 * scale * (1.0 + 0.18 * fast_sin(time * 0.55));
    let swirl = fast_tanh(fast_cos(time * 0.11) * 3.0);

    // Pass 1: 计算目标轨道速度并插入 O(N) 空间哈希网格
    for i in 0..n {
        let bi = i * BOID_STRIDE;
        let cx = boids[bi];
        let cy = boids[bi + 1];
        let spin = boids[bi + 8];
        let curl = boids[bi + 9];
        let orbit = boids[bi + 10];

        let gx = (cx / CELL_SIZE).floor() as i32;
        let gy = (cy / CELL_SIZE).floor() as i32;
        let bucket = ((gx & 63) + ((gy & 63) << 6)) as usize;
        next[i] = head[bucket];
        head[bucket] = i as i32;

        let vx = cx - ox;
        let vy = cy - oy;
        let d_sq = vx * vx + vy * vy;
        let d = if d_sq > 1e-4 { d_sq.sqrt() } else { 0.01 };
        let nx = vx / d;
        let ny = vy / d;
        let ang = fast_atan2(vy, vx);
        let off = (orbit - 120.0) * 0.55 * scale;
        let rr = big_r * (1.0 + 0.3 * fast_sin(3.0 * ang + time * 0.7)) + off;
        let tang = 300.0 * (0.7 + spin * 0.2) * swirl;
        let rad = clamp_f((rr - d) * 4.0, -2600.0, 1400.0);
        let far = clamp_f((d - rr) / 600.0, 0.0, 1.0);

        want[i * 2] = -ny * tang + nx * rad - ny * curl * 400.0 * far;
        want[i * 2 + 1] = nx * tang + ny * rad + nx * curl * 400.0 * far;
    }

    // Pass 2: 3x3 邻格 O(N) 邻居速度对齐 + 限幅积分
    const R_NEIGHBOR_SQ: f32 = 8100.0;
    for i in 0..n {
        let bi = i * BOID_STRIDE;
        let cx = boids[bi];
        let cy = boids[bi + 1];
        let mut cvx = boids[bi + 2];
        let mut cvy = boids[bi + 3];
        let max_speed = boids[bi + 6];
        let max_force = boids[bi + 7];

        let gx_base = (cx / CELL_SIZE).floor() as i32;
        let gy_base = (cy / CELL_SIZE).floor() as i32;

        let mut ax = 0.0f32;
        let mut ay = 0.0f32;
        let mut wsum = 0.0f32;

        for dy_cell in -1..=1 {
            let cy_b = ((gy_base + dy_cell) & 63) << 6;
            for dx_cell in -1..=1 {
                let bucket = (((gx_base + dx_cell) & 63) + cy_b) as usize;
                let mut cur = head[bucket];
                let mut guard = 0usize;
                while cur >= 0 && guard < 48 {
                    let j = cur as usize;
                    cur = next[j];
                    guard += 1;
                    if j == i {
                        continue;
                    }
                    let bj = j * BOID_STRIDE;
                    let ddx = boids[bj] - cx;
                    let ddy = boids[bj + 1] - cy;
                    let d2 = ddx * ddx + ddy * ddy;
                    if d2 >= R_NEIGHBOR_SQ {
                        continue;
                    }
                    let d = d2.sqrt();
                    let w = 1.0 - d / 90.0;
                    ax += boids[bj + 2] * w;
                    ay += boids[bj + 3] * w;
                    wsum += w;
                }
            }
        }

        let mut fx = want[i * 2];
        let mut fy = want[i * 2 + 1];
        if wsum > 0.0 {
            fx = fx * 0.7 + (ax / wsum) * 0.3;
            fy = fy * 0.7 + (ay / wsum) * 0.3;
        }

        let dc_x = cx - ox;
        let dc_y = cy - oy;
        let dist_raw = (dc_x * dc_x + dc_y * dc_y).sqrt() - 180.0 * scale;
        let dist = if dist_raw > 0.0 { dist_raw } else { 0.0 };
        let v_cap = max_speed * (1.3 + if dist / 90.0 < 3.2 { dist / 90.0 } else { 3.2 });
        let l_sq = fx * fx + fy * fy;
        if l_sq > v_cap * v_cap {
            let inv = v_cap / l_sq.sqrt();
            fx *= inv;
            fy *= inv;
        }

        let mut gx = (fx - cvx) * 6.0;
        let mut gy = (fy - cvy) * 6.0;
        let f_cap = max_force * (1.4 + if dist / 50.0 < 5.0 { dist / 50.0 } else { 5.0 });
        let g_sq = gx * gx + gy * gy;
        if g_sq > f_cap * f_cap {
            let inv = f_cap / g_sq.sqrt();
            gx *= inv;
            gy *= inv;
        }

        cvx += gx * dt;
        cvy += gy * dt;
        boids[bi] = cx + cvx * dt;
        boids[bi + 1] = cy + cvy * dt;
        boids[bi + 2] = cvx;
        boids[bi + 3] = cvy;
    }

    // Pass 3: 鼠标 48px 弹性斥力
    let mut touched = 0u32;
    if has_mouse != 0 {
        const R0: f32 = 48.0;
        const R0_SQ: f32 = R0 * R0;
        for i in 0..n {
            let bi = i * BOID_STRIDE;
            let vx = boids[bi] - mx;
            let vy = boids[bi + 1] - my;
            let d_sq = vx * vx + vy * vy;
            if d_sq >= R0_SQ {
                continue;
            }
            touched = 1;
            let d = if d_sq > 1e-4 { d_sq.sqrt() } else { 0.01 };
            let nx = vx / d;
            let ny = vy / d;
            boids[bi] = mx + nx * R0;
            boids[bi + 1] = my + ny * R0;
            let mut cvx = boids[bi + 2];
            let mut cvy = boids[bi + 3];
            let rel = (cvx - tvx) * nx + (cvy - tvy) * ny;
            if rel < 0.0 {
                cvx -= nx * rel * 1.6;
                cvy -= ny * rel * 1.6;
            }
            boids[bi + 2] = cvx + nx * 260.0;
            boids[bi + 3] = cvy + ny * 260.0;
        }
    }

    // Pass 4: 航向角惯性随动与按压衰减
    let ang_step = clamp_f(dt * 8.0, 0.0, 1.0);
    let press_decay = dt * 6.0;
    let rad_to_deg = 180.0 / PI;
    for i in 0..n {
        let bi = i * BOID_STRIDE;
        let cvx = boids[bi + 2];
        let cvy = boids[bi + 3];
        if cvx * cvx + cvy * cvy < 900.0 {
            continue;
        }
        let target_deg = fast_atan2(cvy, cvx) * rad_to_deg + 128.0;
        let diff = rem_euclid_f32(target_deg - boids[bi + 4] + 540.0, 360.0) - 180.0;
        boids[bi + 4] += diff * ang_step;
        let next_press = boids[bi + 5] - press_decay;
        boids[bi + 5] = if next_press > 0.0 { next_press } else { 0.0 };
    }

    touched
}

// ---------------------------------------------------------------------------
// 3. 游标视口裁切与 Canvas2D 仿射矩阵批量打包
// ---------------------------------------------------------------------------

#[no_mangle]
pub extern "C" fn pack_render_cursors(
    count: u32,
    vp_sx: f32,
    vp_sy: f32,
    vp_ox: f32,
    vp_oy: f32,
    vw: f32,
    vh: f32,
    dpr: f32,
) -> u32 {
    let n = (count as usize).min(MAX_CURSORS);
    if n == 0 {
        return 0;
    }
    let inp = unsafe { &*addr_of_mut!(CURSOR_IN_BUF) };
    let out = unsafe { &mut *addr_of_mut!(RENDER_OUT_BUF) };
    let deg_to_rad = PI / 180.0;
    let max_x = vw + 64.0;
    let max_y = vh + 64.0;
    let mut visible = 0usize;

    for i in 0..n {
        let bi = i * CURSOR_IN_STRIDE;
        let x = inp[bi];
        let y = inp[bi + 1];
        let angle = inp[bi + 2];
        let press = inp[bi + 3];
        let sticky = inp[bi + 4] > 0.5;
        let shape_id = inp[bi + 5];

        let sx = if sticky { x } else { x - vp_sx + vp_ox };
        let sy = if sticky { y } else { y - vp_sy + vp_oy };
        if sx < -64.0 || sy < -64.0 || sx > max_x || sy > max_y {
            continue;
        }

        let s = (1.0 - press * 0.1) * dpr;
        let (a, b) = if angle.abs() > 0.05 {
            let rad = angle * deg_to_rad;
            (fast_cos(rad) * s, fast_sin(rad) * s)
        } else {
            (s, 0.0)
        };

        let oi = visible * RENDER_OUT_STRIDE;
        out[oi] = sx * dpr;
        out[oi + 1] = sy * dpr;
        out[oi + 2] = a;
        out[oi + 3] = b;
        out[oi + 4] = shape_id;
        out[oi + 5] = if press > 0.35 { 1.0 } else { 0.0 };
        visible += 1;
    }

    visible as u32
}

// ---------------------------------------------------------------------------
// 4. 晶莹涟漪环形池物理步进（最多 64 并发）
// ---------------------------------------------------------------------------

#[no_mangle]
pub extern "C" fn clear_ripples() {
    let st = unsafe { &mut *addr_of_mut!(RIPPLES_STATE) };
    for i in 0..MAX_RIPPLES {
        st[i * 3 + 2] = -1.0;
    }
}

#[no_mangle]
pub extern "C" fn push_ripple(x: f32, y: f32) {
    let st = unsafe { &mut *addr_of_mut!(RIPPLES_STATE) };
    unsafe {
        let idx = RIPPLE_WRITE_IDX % MAX_RIPPLES;
        RIPPLE_WRITE_IDX = RIPPLE_WRITE_IDX.wrapping_add(1);
        st[idx * 3] = x;
        st[idx * 3 + 1] = y;
        st[idx * 3 + 2] = 0.0;
    }
}

#[no_mangle]
pub extern "C" fn step_ripples(dt: f32) -> u32 {
    let st = unsafe { &mut *addr_of_mut!(RIPPLES_STATE) };
    let out = unsafe { &mut *addr_of_mut!(RIPPLES_OUT) };
    const DUR: f32 = 0.56;
    let mut active = 0usize;

    for i in 0..MAX_RIPPLES {
        let base = i * 3;
        let mut t = st[base + 2];
        if t < 0.0 {
            continue;
        }
        t += dt;
        if t >= DUR {
            st[base + 2] = -1.0;
            continue;
        }
        st[base + 2] = t;

        let p = t / DUR;
        let inv = 1.0 - p;
        let ease = 1.0 - inv * inv * inv;
        let radius = 27.0 * (0.16 + 1.06 * ease);
        let alpha = if p < 0.55 {
            0.92 - (0.5 * p) / 0.55
        } else {
            0.42 * (1.0 - (p - 0.55) / 0.45)
        };

        let oi = active * 4;
        out[oi] = st[base];
        out[oi + 1] = st[base + 1];
        out[oi + 2] = radius;
        out[oi + 3] = alpha;
        active += 1;
    }

    active as u32
}

// ---------------------------------------------------------------------------
// 5. 活跃液态玻璃选区 Top-K 索引筛选
// ---------------------------------------------------------------------------

#[no_mangle]
pub extern "C" fn rank_visible_boxes(count: u32, max_k: u32) -> u32 {
    let n = (count as usize).min(MAX_BOXES);
    let k = (max_k as usize).min(MAX_BOX_OUT);
    if n == 0 || k == 0 {
        return 0;
    }

    let inp = unsafe { &*addr_of_mut!(BOX_IN_BUF) };
    let out = unsafe { &mut *addr_of_mut!(BOX_OUT_BUF) };

    let mut top_idx = [0u32; MAX_BOX_OUT];
    let mut top_area = [-1.0f32; MAX_BOX_OUT];
    let mut found = 0usize;

    for i in 0..n {
        let base = i * BOX_IN_STRIDE;
        let w = inp[base];
        let h = inp[base + 1];
        let area = inp[base + 2];
        if w < 28.0 || h < 28.0 {
            continue;
        }
        let limit = if found < k { found } else { k };
        let mut pos = limit;
        for j in 0..limit {
            if area > top_area[j] {
                pos = j;
                break;
            }
        }
        if pos < k {
            let end = if found < k { found } else { k - 1 };
            let mut s = end;
            while s > pos {
                top_area[s] = top_area[s - 1];
                top_idx[s] = top_idx[s - 1];
                s -= 1;
            }
            top_area[pos] = area;
            top_idx[pos] = i as u32;
            if found < k {
                found += 1;
            }
        }
    }

    for i in 0..found {
        out[i] = top_idx[i];
    }
    found as u32
}
