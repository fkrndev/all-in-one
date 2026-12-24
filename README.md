<img src="src-tauri/icons/icon.png" width="96" alt="">

# all-in-one

Menggabungkan semua AI agent CLI di satu platform. Tujuannya: kita bisa pindah ke AI lain semau kita, **di sesi yang sama**.
Contohnya, satu sesi dikerjakan Devin, lalu saat kuota Devin habis, Claude yang melanjutkan.

Aplikasinya bernama **All in One Code**: aplikasi desktop Windows yang ringan (Tauri 2 + Rust, tampilan HTML/CSS/JS tanpa framework).

## Status

| | |
|---|---|
| Devin CLI | Sudah bisa dipakai |
| Claude Code CLI | Sudah tersambung sebagai sesi sendiri |
| Pindah agent di tengah sesi | Sudah bisa |

Yang sudah ada untuk Devin: sesi dari semua folder, izin dan pertanyaan dari agent, daftar tugas, pesan susulan dan antrean,
tugas latar yang dilanjutkan otomatis, pilihan model dengan harga, terminal, diff git, pratinjau file, skill, konektor MCP,
serta alarm dan notifikasi Windows saat agent butuh kamu.

Kemampuan khusus Devin juga didukung: subagent beserta langkahnya, mengubah perintah sebelum diizinkan, fork dan revert dari
pesan mana pun, pertanyaan sampingan lewat `/btw`, folder kerja tambahan, serta pemakaian token dan biaya. Yang belum: membuka
sesi Devin Cloud.

Untuk Claude: percakapan, izin (perintahnya bisa diubah), pertanyaan, rencana, subagent, tugas latar, model dan effort, pemakaian,
serta konektor MCP. Setiap agent memakai skill, alat, aturan, dan mode izinnya sendiri.

## Pindah agent di sesi yang sama

Klik nama agent di bawah kotak pesan, lalu pilih yang lain. Percakapannya tetap satu:

- Agent yang baru menerima catatan serah terima: pesanmu, jawaban akhir, daftar tugas, dan file yang berubah. Kalau ia pernah bekerja
  di sesi itu, ia hanya diberi tahu yang terjadi selama ia pergi. Percakapan lengkapnya tersedia sebagai file kalau ia butuh detail.
- Catatannya disusun aplikasi, jadi tetap bisa dibuat saat kuota agent sebelumnya habis. Dalam keadaan itu aplikasi menawarkan pindah,
  tidak pernah pindah sendiri.
- Skill, alat, dan mode izin tidak ikut pindah, dan hanya satu agent yang bekerja pada satu waktu.
- Di repositori git, kondisi file dicatat setiap kali berganti agent (`refs/all-in-one/`, di luar cabang mana pun) dan bisa dikembalikan
  lewat **Restore files**.

## Devin dan Claude saling membantu

Minta saja di percakapan, misalnya "tanya Devin soal ini" atau "suruh Claude mengerjakan bagian tes". Agent yang diminta bekerja sebagai
subagent di folder yang sama: langkahnya terlihat di **Background tasks**, izinnya ditanyakan di percakapan itu juga, dan hasilnya
kembali ke agent yang meminta. Pemakaiannya memotong kuota agent yang membantu, jadi aplikasi minta persetujuan sekali per sesi.
Agent pembantu tidak bisa memanggil yang lain lagi.

## Sesi dari Claude Desktop

Sesi lokal Claude Code dari Claude Desktop dan terminal ikut muncul di sidebar. Membukanya hanya membaca; saat kamu mengirim pesan,
percakapannya berlanjut di sini sebagai **salinan**, jadi yang asli tidak berubah. Yang asli hanya terhapus kalau kamu memilih
**Delete original**. Bisa juga langsung dipindah ke Devin.
Perlu [Node.js](https://nodejs.org). Aplikasi mengunduh [Agent SDK](https://www.npmjs.com/package/@anthropic-ai/claude-agent-sdk)
milik Anthropic satu kali (2 MB, versinya dipatok dan dicocokkan dengan checksum); SDK itu punya ketentuan sendiri dan tidak
disertakan di repo ini. Bisa dimatikan di Settings.

Sesi bisa **disematkan** dan **diarsipkan** lewat menu "⋯". Urutan folder dan arsipnya ada di tombol di sebelah filter agent.

## Dua sesi berdampingan

**Open side by side** di menu "⋯" sebuah sesi, atau Ctrl+klik di sidebar. Devin dan Claude bisa bekerja bersamaan di layar yang sama,
masing-masing dengan kotak pesan dan izinnya sendiri. **More → View** mengatur seberapa banyak langkah agent yang ditampilkan:
Summary, Normal, atau Verbose.

## Banyak sesi, antrean, dan menunggu sesuatu

- Beberapa sesi Devin dan Claude bisa bekerja sekaligus; yang sedang bekerja ditandai cahaya di sekeliling barisnya di sidebar.
- Saat agent bekerja, **Enter** menyisipkan pesan ke pekerjaan yang berjalan, dan **Ctrl+Enter** menaruhnya di antrean. Pesan yang
  mengantre bisa dikirim paksa dengan **Send now**.
- Minta agent menjalankan penunggu sebagai perintah latar yang berhenti saat keadaannya berubah. Begitu berhenti, agent melanjutkan
  sendiri, termasuk Devin.

## Perubahan setiap giliran

Setiap kali agent selesai, kartunya menyebut file yang berubah, termasuk oleh perintah terminal. **Undo** mengembalikan filenya saja
dan bisa dibatalkan lagi dengan **Redo**; kalau filenya sudah kamu ubah sesudah itu, aplikasi bertanya dulu. Perlu folder git, dan
cabang serta riwayat git-mu tidak disentuh.

## Panel Changes

Diff dengan nomor baris, warna kode, dan sorotan bagian yang berubah. Klik `cabang → working tree` untuk memilih pembandingnya: yang
belum di-commit, semua sejak cabang utama, cabang lain, atau satu commit. Lingkaran di setiap file menandai yang sudah kamu tinjau;
tandanya gugur sendiri kalau isinya berubah lagi.

## Hemat RAM

Hanya bagian akhir percakapan yang digambar; yang lama dimuat saat kamu menggulir ke atas. Sesi yang tidak dilihat dilepas dari layar,
dan proses Claude yang menganggur lebih dari 10 menit ditutup sampai kamu mengirim pesan lagi. Ingatan agent tidak terpengaruh, karena
konteksnya disimpan Devin dan Claude sendiri.

## Konektor dan plugin

- **Connectors → Add connector:** GitHub, Gmail, Google Drive, Google Sheets, database (PostgreSQL, MySQL, SQLite), atau alamat MCP lain,
  untuk Devin, Claude, atau keduanya. Token dan kata sandi diteruskan ke CLI agent dan tidak disimpan aplikasi ini.
- **More → Plugins:** katalog plugin Claude, atau plugin Devin dari GitHub. Plugin bisa menjalankan perintah di komputermu, jadi
  pasang hanya yang kamu percaya.

## Menyunting file

Buka file di panel kanan (tombol **+**, lalu File), lalu tekan ikon pensil. **Ctrl+S** menyimpan. Kalau agent mengubah file yang
sama, aplikasi tidak menimpanya: kamu memilih memuat isi terbaru atau tetap memakai punyamu. File yang bukan teks UTF-8 atau lebih
dari 1 MB hanya bisa dilihat.

## Tugas terjadwal

Menu **Scheduled** menyimpan pesan yang dikirim sendiri ke Devin atau Claude: sekali pada tanggal tertentu, setiap jam, hari, hari
kerja, atau minggu, atau hanya saat kamu menekan **Run now**. Bisa juga diminta di percakapan, misalnya "besok jam 9 cek error":
agent mengusulkan, lalu kamu memeriksa dan menyimpannya di formulir. Di sesi bermode Bypass, jadwalnya
langsung tersimpan dan kamu diberi tahu di percakapan. Setiap kali berjalan, tugasnya mendapat sesi baru di folder yang dipilih. Aplikasinya harus terbuka;
kalau waktunya terlewat, tugasnya bisa dijalankan satu kali saat aplikasi dibuka lagi. Mode Bypass tidak tersedia untuk tugas
terjadwal, dan kalau agent butuh izin, alarmnya berbunyi dan tugasnya menunggu.

## Bekerja dengan git

- **Komentar di diff:** arahkan mouse ke baris di panel Changes, tulis komentarnya, lalu kirim semuanya sekaligus ke agent.
- **Commit, push, dan pull request** dari panel yang sama, dengan status pemeriksaannya. Pull request perlu [GitHub CLI](https://cli.github.com).
- **Worktree:** pilih di bawah kotak pesan supaya sesinya bekerja di salinan proyek pada cabang baru (`<proyek>.worktrees`). Salinan yang
  masih menyimpan pekerjaan tidak pernah dihapus otomatis.

## Pratinjau browser

Panel Preview menampilkan halaman yang sama untukmu dan agent: agent bisa membuka, melihat, mengklik, dan mengetik di sana. Mesinnya
Microsoft Edge tanpa jendela dengan profil sendiri. Situs selain `localhost` ditanyakan dulu, sekali per situs.

## Peta kode

Setiap sesi membawa [codebase-memory-mcp](https://github.com/DeusData/codebase-memory-mcp) (MIT), supaya agent bisa mencari di indeks
proyek daripada membaca file satu per satu. Agent sendiri yang memutuskan kapan memakainya, dan indeksnya baru dibuat saat itu.

- Menyala sejak awal; sakelarnya di **More → Settings → Code map**.
- Programnya diunduh sekali dari rilis GitHub-nya (47 MB, 352 MB di disk) dan dicocokkan dengan checksum yang dikunci di
  `src-tauri/src/code_map.rs`. Pemasang resminya tidak dijalankan, jadi pengaturan agent lain di komputer tidak berubah.
- Program dan indeksnya ada di `%LOCALAPPDATA%\local.duet.app`. Saat mengindeks, RAM-nya dibatasi 1 GB.

## Dikte

Tombol mikrofon di kotak pesan (atau `Ctrl+M`) mengubah ucapan jadi teks, yang bisa diperbaiki dulu sebelum dikirim. Pengenalnya
[Web Speech API](https://developer.mozilla.org/docs/Web/API/Web_Speech_API) milik Google Chrome yang terpasang, dijalankan tanpa
jendela dengan profil sendiri. **Suaranya dikirim ke Google** selama tombolnya merah; mikrofon mati sendiri setelah 30 detik hening.
Tidak perlu akun atau kunci API. Google tidak mengumumkan batas pemakaiannya, jadi bisa berubah sewaktu-waktu.

## Menjalankan

Perlu [Rust](https://rustup.rs), [Tauri CLI 2](https://tauri.app), dan setidaknya salah satu dari
[Devin CLI](https://docs.devin.ai/cli) atau [Claude Code CLI](https://code.claude.com/docs).

```powershell
cargo tauri build --no-bundle
.\target\release\all-in-one-code.exe D:\proyek
```

All in One Code menjalankan CLI asli yang terpasang di komputer dan memakai login CLI itu sendiri. Tombol **Sign in** hanya menjalankan
perintah login resminya di panel terminal; aplikasi ini tidak membaca atau menyimpan kredensial apa pun.
Lokasi CLI yang lain bisa diatur lewat `AIO_DEVIN` dan `AIO_CLAUDE`. Dikte perlu [Google Chrome](https://www.google.com/chrome/).

Proyek ini tidak berafiliasi dengan Cognition maupun Anthropic.

## Suara

Suara alarm berasal dari [Pixabay](https://pixabay.com/sound-effects/). Pembuat dan ketentuannya ada di
[ui/sounds/CREDITS.md](ui/sounds/CREDITS.md); suara itu tidak ikut lisensi kode di repo ini.

## Isi

- `crates/acp` – pengendali agent lewat [Agent Client Protocol](https://agentclientprotocol.com), tanpa tampilan
- `crates/claude` – pengendali Claude Code lewat mode `stream-json` resminya, beserta catatan percakapan milik aplikasi
- `src-tauri` – jendela, git, pratinjau, server MCP bawaan (`relay.rs`), terminal, notifikasi, sesi gabungan (`combined.rs`, `handoff.rs`, `snapshot.rs`), dan perintah yang dipanggil tampilan
- `ui` – tampilan; yang berbeda antar-agent ada di `ui/agents.js`, dan `ui/vendor` berisi xterm.js (MIT)
- `tests` – termasuk `fake-devin.cmd` dan `fake-claude.cmd`, CLI tiruan untuk mencoba All in One Code tanpa memakai kuota

## Tes

```powershell
cargo test
node --test (Get-Item tests/*.test.mjs)
node tests/window/run.mjs
```
