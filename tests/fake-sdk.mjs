// A stand-in for the Agent SDK: only the three functions the app uses, in the shape of the official definitions (0.3.357).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const all = () => { const file = process.env.FAKE_SDK_STATE; return file && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : []; };
export const listSessions = async ({ includeProgrammatic = true } = {}) => all().filter((s) => includeProgrammatic || !s.program).map(({ messages, program, ...info }) => info);
export const getSessionMessages = async (id) => all().find((s) => s.sessionId === id)?.messages ?? [];
export const deleteSession = async (id) => {
  const list = all(), log = `${process.env.FAKE_SDK_STATE}.dihapus`;
  writeFileSync(log, `${existsSync(log) ? readFileSync(log, 'utf8') : ''}${id}\n`);
  if (!list.some((s) => s.sessionId === id)) throw new Error(`Session ${id} not found`);
  writeFileSync(process.env.FAKE_SDK_STATE, JSON.stringify(list.filter((s) => s.sessionId !== id)));
};
