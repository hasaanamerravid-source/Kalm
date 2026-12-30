use std::hint::black_box;
use std::time::Instant;

fn fib(n: u64) -> u64 {
    if n < 2 {
        n
    } else {
        fib(n - 1) + fib(n - 2)
    }
}

fn main() {
    let n: u64 = std::env::var("KALM_BENCH_N")
        .ok()
        .and_then(|value| value.parse().ok())
        .unwrap_or(28);

    let iterations: u64 = std::env::var("KALM_BENCH_ITERATIONS")
        .ok()
        .and_then(|value| value.parse().ok())
        .unwrap_or(20);

    let mut sink = 0u64;
    let start = Instant::now();

    for _ in 0..iterations {
        sink = sink.wrapping_add(fib(black_box(n)));
    }

    let elapsed = start.elapsed();
    println!(
        "Rust native fib({}) x{}: {:.2?} total, {:.3?} avg, sink={}",
        n,
        iterations,
        elapsed,
        elapsed / iterations as u32,
        black_box(sink)
    );
}
