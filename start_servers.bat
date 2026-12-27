@echo off
setlocal

cd /d "%~dp0"

echo Opening servers...
echo Opening Main Chat
start "Main Chat" cmd /k call "scripts\server\main_chat.bat"
echo Opening Animation Server
start "Animation Server" cmd /k call "scripts\server\server_animation.bat"
echo Opening VRM Server
start "VRM Server" cmd /k call "scripts\server\server_vrm.bat"
echo Opening TTS Server (Chatterbox Turbo on port 8004)
start "TTS Server" cmd /k call "server_tts\tts_server.bat"

endlocal
exit