#![forbid(unsafe_code)]
use std::{env, hint::black_box, thread, time::Instant};

fn budget(available: usize, limit: Option<usize>) -> usize {
    let default = available.saturating_sub(1).clamp(1, 8);
    limit.unwrap_or(default).clamp(1, available.max(1))
}

// Convert interleaved RGB8 to planar float RGB in [0,1].
fn normalize(rgb: &[u8], tensor: &mut [f32]) {
    assert_eq!(rgb.len(), tensor.len());
    assert_eq!(rgb.len() % 3, 0);
    let n = rgb.len() / 3;
    let (red, gb) = tensor.split_at_mut(n);
    let (green, blue) = gb.split_at_mut(n);
    for (i, pixel) in rgb.as_chunks::<3>().0.iter().enumerate() {
        red[i] = pixel[0] as f32 / 255.;
        green[i] = pixel[1] as f32 / 255.;
        blue[i] = pixel[2] as f32 / 255.;
    }
}

fn benchmark(workers: usize) {
    let ready = std::sync::Barrier::new(workers + 1);
    let barrier = std::sync::Barrier::new(workers + 1);
    let start = std::sync::OnceLock::<Instant>::new();
    thread::scope(|s| {
        for _ in 0..workers {
            s.spawn(|| {
                let rgb: Vec<_> = (0..640 * 640 * 3).map(|i| i as u8).collect();
                let mut tensor = vec![0.; rgb.len()];
                normalize(&rgb, &mut tensor);
                ready.wait();
                barrier.wait();
                for _ in 0..100 {
                    normalize(black_box(&rgb), black_box(&mut tensor));
                    black_box(&tensor);
                }
            });
        }
        ready.wait();
        start.set(Instant::now()).unwrap();
        barrier.wait();
    });
    println!(
        "workers={workers} rgb640_normalizations_per_second={:.1}",
        workers as f64 * 100. / start.get().unwrap().elapsed().as_secs_f64()
    );
}

fn main() -> Result<(), String> {
    let available = thread::available_parallelism().map_or(1, usize::from);
    let limit = env::var_os("OMNIEYE_WORKERS")
        .map(|v| {
            v.to_string_lossy()
                .parse::<std::num::NonZeroUsize>()
                .map(usize::from)
                .map_err(|_| "invalid OMNIEYE_WORKERS")
        })
        .transpose()?;
    let workers = budget(available, limit);
    println!(
        "arch={} available_parallelism={available} worker_budget={workers}",
        env::consts::ARCH
    );
    match env::args().nth(1).as_deref() {
        None | Some("probe") => (),
        Some("bench") => {
            benchmark(1);
            if workers > 1 {
                benchmark(workers)
            }
        }
        _ => return Err("usage: omnieye-vision [probe|bench]".into()),
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn budgets() {
        assert_eq!(budget(1, None), 1);
        assert_eq!(budget(4, None), 3);
        assert_eq!(budget(128, None), 8);
        assert_eq!(budget(4, Some(12)), 4);
        assert_eq!(budget(16, Some(2)), 2);
    }
    #[test]
    fn channels() {
        let mut out = [0.; 6];
        normalize(&[255, 0, 0, 0, 255, 0], &mut out);
        assert_eq!(out, [1., 0., 0., 1., 0., 0.]);
    }
}
