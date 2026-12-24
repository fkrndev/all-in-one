// Semua yang berbeda antar-agent ada di sini. Saat Claude disambungkan, tambahkan profilnya di berkas ini.
export const agent = {
  name: 'Devin',
  // SWE-2.1 Max. Urutannya penting: Devin mengembalikan effort ke Medium setiap kali model dipasang.
  defaults: [{ id: 'model', currentValue: 'swe-2-1-medium' }, { id: 'thought_level', currentValue: 'max' }],
  // Mengisi menu utama setelah model bawaan dan model gratis; sisanya ada di "More models".
  featured: [/^claude-opus-5-6/, /^claude-sonnet-5-6/, /^claude-fable-5-2/],
  paidBadge: 'Uses quota',
};
