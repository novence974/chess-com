fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.get(1).map(String::as_str) == Some("bench") {
        arab_engine::uci::bench(args.get(2).and_then(|s| s.parse().ok()).unwrap_or(11));
        return;
    }
    arab_engine::uci::run();
}
