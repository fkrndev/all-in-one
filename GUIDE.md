# All in One Code user guide

[Overview](README.md)

## Agents and features

Devin, Claude Code, Codex, and Muse share a workspace. Switch agents in the same session to continue with an automatic handoff. Features vary by provider.

- **Claude only:** suggestions for your next message, and the 5-hour and weekly limits. Hover over the ring below the message box to see them.
- **Devin only:** handing a task off to Devin Cloud, and sharing a session with your Devin team. Opening cloud sessions is not supported.

- **Codex** works like the other two, through the Codex CLI and its own sign-in: models, effort, permissions, questions, subagents, plan limits, forks and handing over. It uses the copy that comes with the Codex app, or `codex` from npm. Taking back a message with Codex does not restore files, and projects in WSL or on other computers are not supported yet.
- **Muse (unofficial)** works with a muse.ai plan, through [muse-cli](https://github.com/nikships/muse-cli), which is not made by Meta: it can stop working at any time, and muse.ai could limit an account that uses it. Connect it under Settings → Providers: the app sets it up in a folder of its own and opens muse.ai in a window where you sign in. The sign-in stays in a file on this computer and is as good as a password. Muse runs on a computer of Meta, so it asks for each step in its answers, and the app reads, searches, edits and runs commands in the project for it, with the same questions as for other agents. Files that usually hold secrets, and everything outside the project, are asked about separately. Pictures and files go both ways: what you attach is sent to Muse, what it makes shows in the conversation, and it can save its files on this computer or take yours into its workspace. It can use the app's own tools, such as WhatsApp, Preview and notes, and its own connectors on muse.ai, which you reach with the Muse button at the top. Taking back messages, forks and the connectors you added for the other agents do not work with Muse. The other agents can ask Muse for help, after you allow it once per session.
- **Files in chat** appear as pictures or file cards. Use **Save as** to keep a copy, or ask the agent to save it in the project. For Muse, open **Connectors** to see the built-in tools available on this PC or open muse.ai to manage its cloud connections. Files sent to Muse leave this computer. The transfer limit is 200 MB per file. Images over 10 MB appear as file cards.
- **First start:** the programs of the agents that are missing (Devin, Claude Code, Codex and what Muse needs) are downloaded from their makers and installed one after the other, with their official installers. Each can be skipped, and tried again if it fails. Then sign in to those you use; one is enough. Later, a missing one can be installed under Settings → Providers. These are large downloads, and the terms of each maker apply.
- **Call assistant** (the headset in the bar at the right edge) helps while you talk with a client. Give it your CV (PDF, Word or text) and a few words about the conversation, choose the languages and the agent, and press Start. A small window that stays on top hears the others through the computer and you through the microphone, and suggests what you can say, with its meaning in your own language. It may only use what your CV says about you; where something is missing it says so or leaves a gap. Speech becomes text at Google, and the text goes to the chosen agent; the hidden conversation with your CV is deleted afterwards, the transcript is kept. Tell the others when you write a call down, and check whether an interview allows help from AI.
- **Right sidebar**. Drag the colored icons up or down to reorder them. With an icon focused, Alt+Up or Alt+Down also works. The order is saved on this computer.
- **Simplenote** opens its website in a separate webview inside the app. Sign in there. The app has no MCP tool for reading or editing Simplenote. Notes on screen may still be visible in screenshots or screen shares.
- **Task manager** shows running applications with their Windows icons when available. Search by name or process ID, or switch to Performance for the last minute of activity. **This app** totals the local Windows process tree, including agents, terminals, and background helpers. It compares each agent's CPU and memory with a separate visible Devin, Codex or Claude desktop window and its subprocesses. Shared costs appear under **App & helpers**. A dash means no matching process was detected. The desktop numbers include all work in that desktop app. Remote machines and individual browser tabs are outside this comparison. Right-click a row for **End task** or **Open file location**. Ending one external process from its context menu is immediate and loses unsaved work. Groups, processes belonging to this app, the Delete key and the toolbar button ask for confirmation. Windows critical processes are left alone.
- **Find in a session** with Ctrl+F or the magnifier in the title bar: all messages, only yours or only those of the agent, also in the part further up that is not drawn yet. Every message shows when it was sent, with the day or the date when that was not today.
- **Unsent text stays with its session**, also after the app was closed. Pictures added to it last until the app is closed.
- **Hidden from screen sharing** (Settings → General, or the eye in the assistant): Windows leaves all windows of this app out of shared screens, recordings and screenshots, and the app checks that it did. Its notifications are not shown meanwhile. The button in the taskbar stays visible, and a camera pointed at the screen sees everything. This needs Windows 10 version 2004 or later.
- **WhatsApp profile photos** load for visible contacts, groups and channels. Thumbnails stay in a bounded memory cache. Initials or a chat icon remain when a photo is private or unavailable.
- **WhatsApp (unofficial)** (*Connectors* or *More*; once linked it is in the bar at the right edge, with the number of unread messages): link this computer with a QR code or your number, then read and answer your chats here, with files, replies, reactions, polls and search. *Draft* has an agent write the next message from the chat; you send it. In a session you can simply say "answer Budi that it is ready tomorrow": agents can read chats and send messages when you ask them to, and nearly everything else WhatsApp can do (groups, communities, channels, status, labels, privacy). For individual sends, Ask mode shows the message before sending. Automatic replies require a separate watcher approval, even in Bypass mode. What others write in chats is never treated as an order. It uses [whatsapp-rust](https://github.com/oxidezap/whatsapp-rust), which is not made by WhatsApp or Meta: it goes against their terms and can get a number blocked, above all when many people get messages or many numbers are looked up. The sign-in and the history stay in a folder on this computer; what an agent reads goes to that agent. Record voice messages with the microphone button, listen to them first, and play those of others. *Write it down* turns a voice message into text, and agents get that text when they read a chat; the recognizer is the one chosen in Settings → Voice, so with *Google, online* the sound goes to Google, and with *This computer* it stays here. Stickers you sent or received can be sent again. Use **Voice call** in a private chat to call one person. Answer, decline, mute or hang up from the call bar. While a microphone is unavailable the app sends silence and retries the device. If a microphone becomes available during an unmuted call, the other person can hear it automatically. Group calls and video transmission are not supported.
- **Scheduled tasks** can continue one session each time instead of starting a new one, and can have up to ten further steps in the same session, and a step can wait for your "Continue". They can also start when an issue or a pull request is opened on GitHub (looked up every minute with the GitHub CLI). Only those opened by people with access to the repository count, unless you allow everybody. They never run with permissions bypassed.
- **Terminal:** the arrow beside "+" splits it, and opens PowerShell, Git Bash or the Command Prompt.
- **Several models at once:** "+" → **Send to several models** gives one message to up to four models of any agent, each in its own worktree. The Board shows how far they are.
- **Charts and drawings:** agents can show numbers as a chart, with a table behind it, and diagrams or mockups as a drawing. Drawings run no scripts and load nothing from the internet.
- **More → Usage** adds up the tokens of all agents per day and model for the last 30 days, also from outside this app. For Muse only the answers in this app are counted, because muse.ai does not report tokens. It is counted on this computer from the histories the agents keep, and nothing is sent anywhere.
- **Your own keys:** `Ctrl+/` lists all shortcuts, and most can be changed there.
- **More than one Claude account:** Settings → Providers adds one and switches between them, also in the middle of a conversation. Each has its own sign-in; conversations, skills, plugins and settings are shared. The app never switches by itself.
- **Interrupting:** a message sent during a long command moves that command to the background, so Claude answers right away.
- **After a restart**, agents go on with what they were doing when the app closed (Settings). `Ctrl+S` puts a draft aside, and a session's "⋯" menu can snooze it.
- **When a limit is reached**, Claude and Codex go on by themselves once it is reset, as long as the app is open (Settings). Devin does not say when its quota comes back.
- **Long conversations** that nobody used for an hour come with an offer to summarize them first, because going on with all of it costs more.
- **Writing:** the up arrow in an empty box brings back earlier messages, a pasted text of more than 32,000 characters becomes a file, and queued messages can be changed.
- **No project** in the folder menu starts a session in an empty folder of its own, for quick questions.
- **Formulas** written as LaTeX are drawn, with [Temml](https://temml.org). Prices and shell variables stay as they are.
- **Pasted API keys** are offered a place in `.env`, so that only their names enter the conversation. `Ctrl+Shift+V` pastes them as they are.

## Switching agents in the same session

Click the agent's name below the message box and pick the other one. It stays one conversation:

- The new agent gets a handover note with your messages, the final answers, the task list and the changed files. If it worked in
  this session before, it is only told what happened while it was away. The full conversation is available as a file if it needs details.
- The app writes the note itself, so it also works when the previous agent has run out of quota. The app then offers to switch; it
  never switches on its own.
- Skills, tools and permission modes do not carry over, and only one agent works at a time.
- In a git repository, the state of your files is recorded at every switch (under `refs/all-in-one/`, outside any branch). **Restore files** brings it back.

## Watching for messages and other changes

Muse can use the app's `wake` tools to wait for a timer, monitor a file or a JSON API, run a workflow with helpers,
send a desktop notification, and list or cancel waits. It can ask Devin or Claude for help when teamwork is enabled.

With WhatsApp connected, ask Muse, Claude, Codex or Devin to watch **one chat**. For example, "For 30 minutes, reply
to Budi with 'In a meeting, back at 3' if he mentions the invoice." Check the exact recipient and rule before pressing
**Start watcher**. Nothing is enabled by default.

- `whatsapp.watch` supports `notify`, `reply` for fixed text and `ai_reply` for dynamic text. A phrase filter is optional.
  AI replies share up to 12 recent messages with the selected provider. They use its quota and can be wrong.
  After approval, replies go out automatically in your name without another preview.
- Only new incoming messages count. The default duration is one hour and the default cooldown is one minute.
  A manual reply or a newer incoming message supersedes a pending draft.
- Use **Stop watcher** in the WhatsApp chat, **Background tasks**, or ask the agent to use `list_watches` and `stop_watch`.
  Watchers end when the app closes, the session switches agents, or WhatsApp is disconnected.

## Recovering context in a long session

**Settings > Going on alone > Recover session context** is on by default. The app indexes excerpts of requests, replies,
plans, edit paths and tool statuses in `%LOCALAPPDATA%\local.duet.app\recovery.sqlite` on this computer.
The index skips attachments, tool payloads, thinking events and messages matching the shared notes secret filter.
It can still contain private text. Turning the setting off clears the index for all sessions. Reopening a session while enabled can
rebuild its index from the available conversation.

- After a compaction notice from Claude or Codex, or a successful `/compact`, a short checkpoint goes to the active agent
  with the next regular message. No extra turn is started. A pending checkpoint survives an app restart.
- For Devin, including SWE, the app infers a reset when usage falls by at least half from at least 60% of the same model's window.
  This can miss a reset or mistake a drop for one. Use `/recover` before your next message for any agent, including Muse.
- The app MCP tool `recall_session` gives the agent a checkpoint or searches this conversation by keywords, even during a turn.
  Excerpts are limited in length. The agent still needs to check the current files and your latest instructions.

## Devin and Claude helping each other

Just ask, for example "ask Devin about this" or "let Claude do the tests". The other agent works as a subagent in the same folder: you can
follow its steps under **Background tasks**, its permission questions appear in the same conversation, and its result goes back to
the agent that asked. It uses its own quota, so the app asks you once per session. A helper cannot call further helpers.

## Sessions that know about each other

- Ask "which session worked on the login?" or "tell the API session that the schema changed". An agent can list your other sessions, read
  them, and send them messages. Reading a session from another project and sending messages need your approval the first time.
- When an agent notices something worth doing outside the current task, it can show a **suggested task** card. You start it in its own
  session, start it in a worktree, have it done right there, or dismiss it.
- Messages between sessions stop after a few rounds without you, so two agents cannot keep each other busy forever.

## Going back, branching off, and side questions

- **Search** (Ctrl+K) finds sessions by title and folder, and by what was said in them. Choosing a message opens the conversation right there.
  It works on this computer without using your quota. In projects in WSL or over SSH, it only finds titles and folders.
- **Duplicate** in a session's "⋯" menu continues in a copy, and the original stays as it is. **Fork** below any message branches off from that point.
  Both work on the same files, so undo file changes you do not want before you go back. Sessions shared by two agents cannot be forked yet.
- **Revert** removes a message and everything after it, and puts the files back.
- **Side chat** (`Ctrl+;` or `/btw`) answers a question about the conversation without interrupting the work. `/recap` summarizes the session there.

## Code review

Press **Review** in the Changes panel, or type `/code-review`. A fresh session of Devin or Claude, which has not seen your conversation, looks
for real problems in the changes you are viewing. The findings appear as a card and at the right lines of the diff. Send them to be
fixed one at a time or all at once, or dismiss them.

## Working with git

- **Changes panel:** a diff with line numbers, syntax colors and highlighted edits. Click `branch → working tree` to choose what to compare:
  uncommitted work, everything since the main branch, another branch, or one commit. Mark files as reviewed; the mark disappears when a file changes again.
- **Comments:** hover over a line, write a comment, and send them all to the agent at once.
- **Commit, push and pull requests** from the same panel, with the state of the checks. Pull requests need the [GitHub CLI](https://cli.github.com).
- **Auto-fix**, in the pull request's "⋯" menu: while the app is open, it looks at the pull request every minute. When a check fails, a conflict
  appears, or someone who can push to the repository comments, the agent fixes it, commits, and pushes to the same branch. Comments from anyone else are ignored.
  It stops after five tries that do not help.
- **Merge when ready** turns on GitHub's own auto-merge. Sessions can also be archived when their pull request is done (off by default, in Settings).
- **Worktree:** choose it below the message box, and the session works in a copy of the project on a new branch (`<project>.worktrees`). A copy that
  still holds work is never deleted automatically.

Every time an agent finishes, a card lists the files it changed, including changes made by terminal commands. **Undo** puts only the files back, and
**Redo** reverses that. If you changed a file since, the app asks first. This needs a git folder; your branches and history are not touched.

## Preview

The Preview panel shows the same page to you and to the agent, which can open it, look at it, click and type. It runs Microsoft Edge without
a window, with its own profile. Sites other than `localhost` need your approval, once per site.

- **Dev server:** the panel starts your project's server and opens the page. The command comes from `.claude/launch.json` (the format Claude Code
  Desktop uses) or from `package.json`. When an agent wants to start it, you approve each command once.
- **Point at an element:** press the target button and click something on the page. A picture, its HTML and its location go into your message.
- **Checking its own work:** in projects with a dev server, agents are asked to look at the page after changing it. Turn this off in Settings, or
  with `"autoVerify": false` in `launch.json`.

## Many sessions at once

- Several Devin and Claude sessions can work at the same time. A light travels around the row of each session that is working.
- While an agent works, **Enter** adds your message to the running work, and **Ctrl+Enter** queues it. **Send now** pushes a queued message in,
  and **Stop and send** stops the current work and starts on that message instead. Drag queued messages to change their order.
- **Open side by side** in a session's "⋯" menu, or Ctrl+click in the sidebar, shows two sessions next to each other.
- Agents continue by themselves when something they started in the background ends, so you can tell one to wait and then go on. Claude does this
  on its own. Devin gets tools for it from the app: one to be woken when a command or subagent ends, and one to be woken after some time. Each time
  uses one turn. Agents never stop going on by themselves, unless you press Stop or turn on **Pause after going on by itself** in Settings. It is off at first; you choose the number (10 to begin with) and whether it counts for Devin, Claude or both.
- Devin can also wait for a web site, such as the status of a job: the app asks the site's API from one of its pages in [ego lite](https://lite.ego.app), so your
  sign-in counts, and wakes Devin when a field changes, once or each time until a certain outcome. Tokens stay in the browser, only the chosen fields go
  to the model, and only GET is used. It does not ask first: a line in the conversation names the site, with a button to cancel. Claude does it with a
  background command of its own. Devin can list and cancel what it waits for, and it is also listed under **Background tasks**. Timers and API watches go on in
  the same conversation after the app was restarted.
- The sidebar shows how many things still run in the background of a session. Click the number to see them.
- Devin and Claude share **notes** about a project: what one of them finds out, such as how to run the tests, the other knows at the start of its next session.
  You see every note and can undo it, and **Shared notes** in the Environment panel opens the list. Notes that look like passwords or keys are refused. The file is in
  `%LOCALAPPDATA%\local.duet.app\notes`, not in your project, and the switch is in Settings.
- Devin also gets tools it lacks: **monitor** wakes it at matching lines in a log while the command goes on, **workflow** lets several helpers work on the
  steps of a plan, **notify_user** shows a Windows notification, and **language** answers questions about definitions, uses and errors from the language
  server of the project, if one is installed. That server only runs while it is asked something and stops after five minutes.
- Agents can ask for something with a **form** on a card in the conversation. Secret fields go straight into `.env` and are not sent to the model. The **+**
  next to the message box has **Add to .env** for doing that yourself.
- Pictures a step read or made show small on its row. Click one to see it large.
- You can type and press Enter while an agent is still starting. The message is sent as soon as the agent is ready.
- **Active** at the top of the sidebar collects the sessions that work, need you, or were used in the last 24 hours, from every folder and both agents.
  "⋯" → **Remove from Active** takes one out until you use it again; the button next to the agent filter turns the section off.
- Drag sessions in the sidebar to put them in your own order. New ones still appear on top. Escape puts a dragged one back.
- Settings has 11 color themes, each with a light and a dark version and a scene that goes with it. Pick another scene, use a picture of your own, or turn it off.
- A fork stands under the session it came from in the sidebar; the arrow folds forks away.
- **Board** shows all sessions at a glance: which one needs you, works, waits in the background, or is finished.
- The steps of the work stay in sight above the message box. Agents can also show you a file in the conversation, and read your terminal panel when you refer to it.
- **More → Services** lists Docker containers and dev servers, with their logs, and starts, stops or restarts them. Agents can start them too, after asking you.
- Markdown you paste into the message box is shown as it will look; click it to edit. `Shift+Enter` goes on with a numbered or bulleted list.
- **Settings** has one sound for both alarms, sounds of your own, and updates of this app: it downloads the newest release from GitHub, checks it, and installs it
  once no agent works. It only looks for one when you press the button.
- Questions of an agent come one at a time: a click on an answer goes on to the next. You can also just type your answer in the message box.
- **Terminal:** a dot beside each PowerShell command shows whether it went well, with a menu to run it again, copy what it printed, or add it to the chat. `Ctrl+F` finds
  text, web addresses can be clicked, and tabs are named after their command.
- Commands in an answer have a **run** button, which opens them in a new tab of the terminal panel.
- **Code view** (`Ctrl+E`) shows the folders of the project next to its files, for changes you make by hand. Drag the edge of the sidebar to make it wider.
- When an answer is cut off at the model's output limit, the agent is told to go on from there. With the pause below turned on, it stops after three
  times in a row, because it may be going around in circles.
- **Scheduled** sends a saved message to an agent once, hourly, daily, on weekdays, weekly, or when you press **Run now**. You can also ask for it in
  a conversation; the agent proposes, and you check and save. The app has to be open. A missed run can happen once when it opens again.

## Projects in WSL and on other computers

**Projects → Open in WSL or over SSH** opens a folder in a WSL distribution or on another computer. The agent, git and the terminal run there, with the
programs and the sign-in of that computer, so Claude Code or Devin has to be installed there. If one is missing, the app offers to run its official installer.

SSH uses the keys and the configuration of your Windows account. The app never asks for passwords, so set up a key that works without a question.
Over SSH, agents do not get the app's own tools, such as the preview, the code map, messages to other sessions, and helping each other. In WSL they get all
of them except the code map. The Permissions and Hooks pages only change settings on this computer.

## Computer use

Agents can operate applications on your computer, for example to fill in a spreadsheet or try out a program you are building. This is off until you turn on
**Let agents use applications on this computer** in Settings.

- Every application needs your approval, once per session. In Bypass mode the app asks nothing; a line in the conversation says what is used. Agents see the windows of that application, never your whole screen.
- Buttons and fields are used through Windows' accessibility interface where possible, without taking your mouse. For the rest, the app waits until you
  have let go of the mouse and keyboard.
- Terminals, browsers, password managers, Windows' system settings, and the apps that run the agents can never be used. Code editors can be
  looked at, but not typed in, and password fields are never filled in.

## Panels

**Environment > Instructions > Add** or **Open** takes you directly to the built-in editor for `AGENTS.md`
(`CLAUDE.md` for Claude). Use **Save** or **Ctrl+S**. If the file changed on disk, the editor asks before overwriting it.

Drag the side panel's bar to move the panel to the left, right or bottom. Drag its edge to resize it, and drag tabs to reorder them. Drag a tab
out of the window, or choose **Open this tab in its own window**, to put it on another screen. Close that window and the tab returns, with unsaved edits.

Click a link to a file, or a file name in code, to open it in the side panel, at its line when there is one.

Right-click a message to copy it as text or Markdown, attach it to your next message, fork from it, or **pin it as a chapter**. The pin button next to the
session's title lists its chapters and jumps to them, also in long conversations.

Right-click a file name anywhere to open it in VS Code or another installed editor, attach it to your message, show it in Explorer, or copy
its path. `Ctrl+/` lists all keyboard shortcuts.

To edit a file, open it in the side panel, press the pencil, and save with **Ctrl+S**. If an agent changed the same file in the meantime, nothing
is overwritten: you choose which version to keep. Files that are not UTF-8 text, or are larger than 1 MB, can only be viewed.

## Permissions, hooks, connectors and plugins

- **More → Permissions:** what an agent may always do, must always ask, or may never do.
- **More → Hooks:** commands an agent runs by itself at certain moments, such as formatting files after each change.
- **Connectors → Add connector:** GitHub, Gmail, Google Drive, Google Sheets, a database (PostgreSQL, MySQL, SQLite), or any other MCP address,
  for Devin, Claude, or both. Tokens and passwords are passed to the agent's CLI and are not stored by this app.
- **More → Plugins:** Claude's plugin catalog, or Devin plugins from GitHub. Plugins can run commands on your computer, so only install what you trust.

These pages change the agents' own settings files, so the settings also apply outside this app.

## Slides and mind maps

Both are in the bar at the right edge, and are kept in the app's data folder on this computer.

- Ask an agent for them, for example "make six slides about this project". A card in the conversation opens them.
- **Slides** are designed as HTML. Click something to move, resize or recolor it, and double-click a text to write. **Ask an agent** changes a single slide and leaves the others alone. The notes below a slide are only for you.
- **Present** (F5) fills the screen. If the app is hidden from screen sharing, others do not see the presentation either.
- **Save as** gives a PowerPoint file, a PDF, a picture or a web page. In PowerPoint the texts can be edited, while shapes and backgrounds are one picture.
- **Mind maps**: Tab adds a child, Enter a sibling. Presenting shows one branch at a time in large letters.

## Dictation and call transcripts

Select the arrow next to **Dictate** to choose a microphone or transcribe what plays through a speaker or headset. Switching sources briefly restarts recognition and keeps the words already entered. Computer audio needs confirmation each time, since it can include other apps.

For a **WhatsApp voice call**, choose the headset icon in the call bar to change the microphone and speaker independently. You can switch during a call without hanging up or unmuting. If a selected device disappears, reconnect it or choose **Windows default**. The call stays connected.

**Settings > Voice** remembers these choices separately on this computer. They do not change Windows sound settings or affect WhatsApp voice notes.

**Settings → Where speech becomes text** offers two ways: Google through your Chrome, or this computer. The second one downloads
[whisper.cpp](https://github.com/ggml-org/whisper.cpp) and a model once (260 MB). Your voice then stays here, and dictation works without the internet; the text
comes a few seconds after each pause, and about 1 GB of memory is used while you dictate. Call transcripts always use Google.

The microphone button (or `Ctrl+M`) turns speech into text, with a wave that follows your voice. The square (or `Esc`)
stops so that you can correct the text first; the send button sends it with the last words. **+ → Write down a call** does the same for Google Meet,
Zoom, or anything else that plays on your computer, and keeps what you say apart from what the others say.

Both use the [Web Speech API](https://developer.mozilla.org/docs/Web/API/Web_Speech_API) of the Google Chrome you have installed, running without
a window and with its own profile. **The sound is sent to Google** while they are on. During a call that includes everything your computer plays, so ask the
others first. No account or API key is needed. Google does not publish a usage limit, so this can change at any time. Transcripts are saved in
`%LOCALAPPDATA%\local.duet.app\transcripts`.

## Sessions from Claude Desktop

Local Claude Code sessions from Claude Desktop and the terminal appear in the sidebar. Opening one only reads it. When you send a message, the
conversation continues here as a **copy**, so the original does not change. The original is only deleted if you choose **Delete original**.

This needs [Node.js](https://nodejs.org). The app downloads Anthropic's [Agent SDK](https://www.npmjs.com/package/@anthropic-ai/claude-agent-sdk) once
(2 MB, with a pinned version and checksum). The SDK has its own terms and is not part of this repository. You can turn this off in Settings.

## Code map

Every session comes with [codebase-memory-mcp](https://github.com/DeusData/codebase-memory-mcp) (MIT), so agents can look things up in an index of your
project instead of reading file after file. The app makes the index in the background when you open a session in a Git project with at least 40 code files,
and tells agents what it is good for: an overview of a project they do not know. Its lists of callers were partly wrong in our tests, so agents are told to check those.

- On by default; the switch is in **Settings → Code map**.
- It is downloaded once from its GitHub releases (47 MB, 352 MB on disk) and checked against the checksum in `src-tauri/src/code_map.rs`. Its own installer is
  not run, so the settings of other agents on your computer do not change.
- The program and its indexes live in `%LOCALAPPDATA%\local.duet.app`. Indexing uses at most 1 GB of memory.

## Memory use

Only the last part of a conversation is drawn; older parts load as you scroll up. Sessions you are not looking at are released from the screen, and a
Claude process that has been idle for 10 minutes is closed until your next message. This does not affect what the agents remember, because Devin and
Claude keep their own context.

## Installing

Download the installer from the [latest release](https://github.com/fkrndev/all-in-one/releases/latest) and open it. It is for Windows 10 and 11 (64-bit),
and it is not signed, so Windows may warn about an unknown publisher; **More info → Run anyway** goes on. The programs of the agents
([Devin CLI](https://docs.devin.ai/cli), [Claude Code CLI](https://code.claude.com/docs), Codex) are installed at the first start if they are missing. Muse
also needs [Git for Windows](https://git-scm.com) to run commands.

## Building it yourself

You need [Rust](https://rustup.rs), [Tauri CLI 2](https://tauri.app), and at least one of
[Devin CLI](https://docs.devin.ai/cli) and [Claude Code CLI](https://code.claude.com/docs).

```powershell
cargo tauri build --no-bundle
.\target\release\all-in-one-code.exe D:\project
```

All in One Code runs the original CLIs installed on your computer and uses their own sign-in. The **Sign in** button only runs the official
sign-in command in the terminal panel; this app does not read or store any credentials. Settings shows the version of each CLI and can run its official update in the background, without a terminal.
Set `AIO_DEVIN` and `AIO_CLAUDE` if a CLI is installed somewhere else. Dictation needs [Google Chrome](https://www.google.com/chrome/).

This project is not affiliated with Cognition or Anthropic.

## Sounds

The alarm sounds come from [Pixabay](https://pixabay.com/sound-effects/). Their creators and terms are listed in
[ui/sounds/CREDITS.md](ui/sounds/CREDITS.md); the sounds are not covered by the license of the code in this repository.

## Layout

- `crates/acp` – drives an agent through the [Agent Client Protocol](https://agentclientprotocol.com), without any interface
- `crates/claude` – drives Claude Code through its official `stream-json` mode, and keeps the app's own record of the conversation
- `src-tauri` – the window, git, preview, built-in MCP servers (`relay.rs`), terminal, notifications, combined sessions (`combined.rs`, `handoff.rs`, `snapshot.rs`), and the commands the interface calls
- `ui` – the interface; what differs between agents is in `ui/agents.js`, and `ui/vendor` holds xterm.js (MIT)
- `tests` – includes `fake-devin.cmd` and `fake-claude.cmd`, stand-ins that let you try the app without using any quota

## Tests

```powershell
cargo test
node --test (Get-Item tests/*.test.mjs)
node tests/window/run.mjs
```
