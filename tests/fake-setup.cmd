@echo off
rem Stands in for the installers of the agents. Codex fails the first time.
if "%1"=="codex" if not exist "%FAKE_SETUP%\tried.txt" (echo x>"%FAKE_SETUP%\tried.txt"& echo No connection to the server. 1>&2& exit /b 1)
ping -n 3 127.0.0.1 >nul
>"%FAKE_SETUP%\late-%1.cmd" echo @call "%~dp0fake-%1.cmd" %%*
