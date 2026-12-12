fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.get(1).map(String::as_str) == Some("bench") {
        arab_engine::uci::bench(args.get(2).and_then(|s| s.parse().ok()).unwrap_or(11));
        return;
    }
    if matches!(args.get(1).map(String::as_str), Some("--version" | "version")) {
        println!("{} {} ({})", arab_engine::uci::NAME, arab_engine::uci::VERSION, arab_engine::nnue::describe());
        return;
    }
    arab_engine::uci::run();
}
