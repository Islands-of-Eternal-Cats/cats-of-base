//! Метка сборки (§12.467): по ней видно, из какого кода собрано ядро.
//!
//! Метка — `src:<хеш исходников>` и, если доступен git, `git:<коммит>` с
//! `+dirty` при незакоммиченных правках. Хеш исходников нужен сам по себе:
//! пока правки не закоммичены, коммит у двух разных сборок один и тот же, а
//! код уже разный. Симуляция метку не читает — её пишут в снимок партии и
//! показывает вид, детерминизм (§11) она не трогает.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

fn main() {
    println!("cargo:rerun-if-changed=src");
    println!("cargo:rerun-if-changed=Cargo.toml");
    // Коммит и «грязность» меняются без правки `src/`: новый коммит двигает
    // `HEAD` или ветку, а `git add`/коммит — индекс.
    for git in [".git/HEAD", ".git/index", ".git/refs/heads"] {
        if Path::new(git).exists() {
            println!("cargo:rerun-if-changed={git}");
        }
    }

    let mut files = Vec::new();
    collect(Path::new("src"), &mut files);
    files.push(PathBuf::from("Cargo.toml"));
    files.sort();
    // FNV-1a, как `save::fingerprint`: путь и содержимое каждого файла.
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for f in &files {
        let bytes = fs::read(f).unwrap_or_default();
        for b in f.to_string_lossy().as_bytes().iter().chain(&bytes) {
            h ^= u64::from(*b);
            h = h.wrapping_mul(0x1000_0000_01b3);
        }
    }
    let mut label = format!("src:{:08x}", h as u32);

    let git = |args: &[&str]| {
        Command::new("git")
            .args(args)
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
    };
    if let Some(commit) = git(&["rev-parse", "--short", "HEAD"]) {
        let dirty = git(&["status", "--porcelain", "--", "src", "Cargo.toml"])
            .is_some_and(|s| !s.is_empty());
        label.push_str(&format!(
            " git:{commit}{}",
            if dirty { "+dirty" } else { "" }
        ));
    }
    println!("cargo:rustc-env=SP_BUILD={label}");
}

fn collect(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for e in entries.flatten() {
        let p = e.path();
        if p.is_dir() {
            collect(&p, out);
        } else {
            out.push(p);
        }
    }
}
