# all-in-one

Menggabungkan semua AI agent CLI di satu platform. Tujuannya: kita bisa pindah ke AI lain semau kita, **di sesi yang sama**.
Contohnya, satu sesi dikerjakan Devin, lalu saat kuota Devin habis, Claude yang melanjutkan.

Aplikasinya bernama **All in One Code**: aplikasi desktop Windows yang ringan (Tauri 2 + Rust, tampilan HTML/CSS/JS tanpa framework).

## Status

| | |
|---|---|
| Devin CLI | Sudah bisa dipakai |
| Claude Code CLI | Berikutnya |
| Pindah agent di tengah sesi | Setelah Claude tersambung |

Yang sudah ada untuk Devin: sesi dari semua folder, izin dan pertanyaan dari agent, daftar tugas, pesan susulan dan antrean,
tugas latar yang dilanjutkan otomatis, pilihan model dengan harga, terminal, diff git, pratinjau file, skill, konektor MCP,
serta alarm dan notifikasi Windows saat agent butuh kamu.

Kemampuan khusus Devin juga didukung: subagent beserta langkahnya, mengubah perintah sebelum diizinkan, fork dan revert dari
pesan mana pun, pertanyaan sampingan lewat `/btw`, folder kerja tambahan, serta pemakaian token dan biaya. Yang belum: membuka
sesi Devin Cloud.

## Menjalankan

Perlu [Rust](https://rustup.rs), [Tauri CLI 2](https://tauri.app), dan [Devin CLI](https://docs.devin.ai/cli) yang sudah login.

```powershell
cargo tauri build --no-bundle
.\target\release\all-in-one-code.exe D:\proyek
```

All in One Code memakai login Devin yang sudah ada di komputer dan tidak menyimpan kredensial apa pun.
Lokasi Devin yang lain bisa diatur lewat `AIO_DEVIN`.

## Suara

Suara alarm berasal dari [Pixabay](https://pixabay.com/sound-effects/). Pembuat dan ketentuannya ada di
[ui/sounds/CREDITS.md](ui/sounds/CREDITS.md); suara itu tidak ikut lisensi kode di repo ini.

## Isi

- `crates/acp` – pengendali agent lewat [Agent Client Protocol](https://agentclientprotocol.com), tanpa tampilan
- `src-tauri` – jendela, terminal, notifikasi, dan perintah yang dipanggil tampilan
- `ui` – tampilan; yang berbeda antar-agent ada di `ui/agents.js`, dan `ui/vendor` berisi xterm.js (MIT)
- `tests` – termasuk `fake-devin.cmd`, Devin tiruan untuk mencoba All in One Code tanpa memakai kuota

## Tes

```powershell
cargo test
node --test (Get-Item tests/*.test.mjs)
node tests/window/run.mjs
```
