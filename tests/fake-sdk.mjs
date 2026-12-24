// Agent SDK tiruan: hanya dua fungsi yang dipakai aplikasi, dengan bentuk dari definisi resminya (0.3.357).
import { existsSync, readFileSync } from 'node:fs';

const all = () => { const file = process.env.FAKE_SDK_STATE; return file && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : []; };
export const listSessions = async ({ includeProgrammatic = true } = {}) => all().filter((s) => includeProgrammatic || !s.program).map(({ messages, program, ...info }) => info);
export const getSessionMessages = async (id) => all().find((s) => s.sessionId === id)?.messages ?? [];
