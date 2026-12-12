//! arab-train: train our NNUE on records from `arab-datagen`. Plain Rust, no external libraries.
//!
//! Loss: MSE between sigmoid(output) and lambda * result + (1 - lambda) * sigmoid(score / SCALE),
//! all from the side to move. Optimiser: Adam. Output: quantised network file (see src/nnue.rs).
//!
//! Usage: arab-train --data FILE[,FILE...] --out FILE [--epochs N] [--lr X] [--lambda X]
//!                   [--batch N] [--threads T] [--seed S]

use arab_engine::bitboard::{init, Rng};
use arab_engine::nnue::{feature, unpack, HIDDEN as H, INPUTS, QA, QB, RECORD, SCALE};
use std::io::Write;

struct Params { w1: Vec<f32>, b1: Vec<f32>, w2: Vec<f32>, b2: f32 }

impl Params {
    fn zeros() -> Params { Params { w1: vec![0.0; INPUTS * H], b1: vec![0.0; H], w2: vec![0.0; 2 * H], b2: 0.0 } }
    fn add(&mut self, o: &Params) {
        for (a, b) in self.w1.iter_mut().zip(&o.w1) { *a += b; }
        for (a, b) in self.b1.iter_mut().zip(&o.b1) { *a += b; }
        for (a, b) in self.w2.iter_mut().zip(&o.w2) { *a += b; }
        self.b2 += o.b2;
    }
}

fn sigmoid(x: f32) -> f32 { 1.0 / (1.0 + (-x).exp()) }

struct Sample { stm: Vec<usize>, nstm: Vec<usize>, target: f32 }

fn sample(r: &[u8], lambda: f32) -> Sample {
    let (pieces, score, result, side) = unpack(r);
    let stm: Vec<usize> = pieces.iter().map(|&(c, k, sq)| feature(side, c, k, sq)).collect();
    let nstm: Vec<usize> = pieces.iter().map(|&(c, k, sq)| feature(side ^ 1, c, k, sq)).collect();
    let (score_stm, res_stm) = if side == 0 { (score as f32, result as f32 / 2.0) } else { (-score as f32, 1.0 - result as f32 / 2.0) };
    Sample { stm, nstm, target: lambda * res_stm + (1.0 - lambda) * sigmoid(score_stm / SCALE as f32) }
}

/// Forward pass; when `g` is given, accumulate gradients. Returns the loss.
fn step(p: &Params, s: &Sample, g: Option<&mut Params>) -> f32 {
    let mut a = [[0f32; H]; 2];
    for (side, feats) in [&s.stm, &s.nstm].into_iter().enumerate() {
        a[side].copy_from_slice(&p.b1);
        for &f in feats { let row = &p.w1[f * H..(f + 1) * H]; for i in 0..H { a[side][i] += row[i]; } }
    }
    let mut o = p.b2;
    for side in 0..2 { for i in 0..H { o += a[side][i].clamp(0.0, 1.0) * p.w2[side * H + i]; } }
    let pr = sigmoid(o);
    let err = pr - s.target;
    if let Some(g) = g {
        let d = 2.0 * err * pr * (1.0 - pr);
        g.b2 += d;
        for (side, feats) in [&s.stm, &s.nstm].into_iter().enumerate() {
            let mut ga = [0f32; H];
            for i in 0..H {
                let x = a[side][i];
                g.w2[side * H + i] += d * x.clamp(0.0, 1.0);
                if x > 0.0 && x < 1.0 { ga[i] = d * p.w2[side * H + i]; }
            }
            for i in 0..H { g.b1[i] += ga[i]; }
            for &f in feats { let row = &mut g.w1[f * H..(f + 1) * H]; for i in 0..H { row[i] += ga[i]; } }
        }
    }
    err * err
}

struct Adam { m: Params, v: Params, t: i32 }

fn adam(p: &mut [f32], g: &[f32], m: &mut [f32], v: &mut [f32], lr: f32, bc1: f32, bc2: f32, clip: f32) {
    for i in 0..p.len() {
        if g[i] == 0.0 && m[i] == 0.0 { continue; }
        m[i] = 0.9 * m[i] + 0.1 * g[i];
        v[i] = 0.999 * v[i] + 0.001 * g[i] * g[i];
        p[i] -= lr * (m[i] / bc1) / ((v[i] / bc2).sqrt() + 1e-8);
        p[i] = p[i].clamp(-clip, clip);
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let (mut epochs, mut lr, mut lambda, mut batch, mut threads, mut seed) = (12usize, 0.001f32, 0.3f32, 16384usize, 4usize, 1u64);
    let (mut data, mut out) = (String::new(), String::new());
    let mut i = 1;
    while i < args.len() {
        let next = args.get(i + 1).cloned().unwrap_or_default();
        match args[i].as_str() {
            "--data" => data = next,
            "--out" => out = next,
            "--epochs" => epochs = next.parse().unwrap(),
            "--lr" => lr = next.parse().unwrap(),
            "--lambda" => lambda = next.parse().unwrap(),
            "--batch" => batch = next.parse().unwrap(),
            "--threads" => threads = next.parse().unwrap(),
            "--seed" => seed = next.parse().unwrap(),
            _ => { eprintln!("unknown argument {}", args[i]); std::process::exit(2); }
        }
        i += 2;
    }
    init();
    let mut raw = Vec::new();
    for f in data.split(',') {
        let mut b = std::fs::read(f).expect("read data");
        b.truncate(b.len() / RECORD * RECORD);
        raw.extend_from_slice(&b);
    }
    let n = raw.len() / RECORD;
    eprintln!("{n} positions");
    let mut rng = Rng::new(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1);
    let mut idx: Vec<usize> = (0..n).collect();
    for i in (1..n).rev() { let j = (rng.next() % (i as u64 + 1)) as usize; idx.swap(i, j); }
    let n_val = (n / 100).min(50_000);
    let (val, train) = idx.split_at(n_val);
    let val: Vec<Sample> = val.iter().map(|&k| sample(&raw[k * RECORD..(k + 1) * RECORD], lambda)).collect();
    let mut train = train.to_vec();

    let mut p = Params::zeros();
    let r = |rng: &mut Rng, s: f32| ((rng.next() >> 11) as f32 / (1u64 << 53) as f32 * 2.0 - 1.0) * s;
    for w in p.w1.iter_mut() { *w = r(&mut rng, 0.1); }
    for w in p.w2.iter_mut() { *w = r(&mut rng, 1.0 / (2.0 * H as f32).sqrt()); }
    let mut opt = Adam { m: Params::zeros(), v: Params::zeros(), t: 0 };
    let start = std::time::Instant::now();

    for epoch in 0..epochs {
        for i in (1..train.len()).rev() { let j = (rng.next() % (i as u64 + 1)) as usize; train.swap(i, j); }
        let elr = if epoch * 10 < epochs * 6 { lr } else if epoch * 10 < epochs * 9 { lr * 0.2 } else { lr * 0.04 };
        let mut loss_sum = 0f64;
        for chunk in train.chunks(batch) {
            let per = chunk.len().div_ceil(threads);
            let (grads, losses): (Vec<Params>, Vec<f64>) = std::thread::scope(|sc| {
                let hs: Vec<_> = chunk.chunks(per).map(|part| {
                    let (p, raw) = (&p, &raw);
                    sc.spawn(move || {
                        let mut g = Params::zeros();
                        let mut l = 0f64;
                        for &k in part { l += step(p, &sample(&raw[k * RECORD..(k + 1) * RECORD], lambda), Some(&mut g)) as f64; }
                        (g, l)
                    })
                }).collect();
                hs.into_iter().map(|h| h.join().unwrap()).unzip()
            });
            let mut g = Params::zeros();
            for x in &grads { g.add(x); }
            loss_sum += losses.iter().sum::<f64>();
            let scale = 1.0 / chunk.len() as f32;
            for x in g.w1.iter_mut().chain(g.b1.iter_mut()).chain(g.w2.iter_mut()) { *x *= scale; }
            g.b2 *= scale;
            opt.t += 1;
            let (bc1, bc2) = (1.0 - 0.9f32.powi(opt.t), 1.0 - 0.999f32.powi(opt.t));
            adam(&mut p.w1, &g.w1, &mut opt.m.w1, &mut opt.v.w1, elr, bc1, bc2, 1.98);
            adam(&mut p.b1, &g.b1, &mut opt.m.b1, &mut opt.v.b1, elr, bc1, bc2, 1.98);
            adam(&mut p.w2, &g.w2, &mut opt.m.w2, &mut opt.v.w2, elr, bc1, bc2, 100.0);
            let mut b2 = [p.b2]; let (mut m2, mut v2) = ([opt.m.b2], [opt.v.b2]);
            adam(&mut b2, &[g.b2], &mut m2, &mut v2, elr, bc1, bc2, 100.0);
            p.b2 = b2[0]; opt.m.b2 = m2[0]; opt.v.b2 = v2[0];
        }
        let vl: f64 = val.iter().map(|s| step(&p, s, None) as f64).sum::<f64>() / val.len().max(1) as f64;
        eprintln!("epoch {} lr {:.5} train {:.6} val {:.6} {:.0}s", epoch + 1, elr, loss_sum / train.len() as f64, vl, start.elapsed().as_secs_f64());
        write_net(&p, &out);
    }
}

fn write_net(p: &Params, path: &str) {
    let q = |x: f32, s: i32| (x * s as f32).round().clamp(-32767.0, 32767.0) as i16;
    let mut b = Vec::new();
    for &w in &p.w1 { b.extend_from_slice(&q(w, QA).to_le_bytes()); }
    for &w in &p.b1 { b.extend_from_slice(&q(w, QA).to_le_bytes()); }
    for &w in &p.w2 { b.extend_from_slice(&q(w, QB).to_le_bytes()); }
    b.extend_from_slice(&q(p.b2, QA * QB).to_le_bytes());
    std::fs::File::create(path).and_then(|mut f| f.write_all(&b)).expect("write net");
}
