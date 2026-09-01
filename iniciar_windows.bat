@echo off
title Sistema Biometrico Facial & OSC
echo ===================================================
echo   INICIALIZANDO SISTEMA BIOMETRICO LOCAL & OSC
echo ===================================================
echo.

:: Verificar se o Node.js esta instalado
where node >nul 2>nul
if %errorlevel% neq 0 (
    echo [ERRO] Node.js nao foi encontrado no seu computador!
    echo Por favor, baixe e instale o Node.js LTS em: https://nodejs.org
    echo Apos instalar, execute este arquivo novamente.
    echo.
    pause
    exit /b
)

:: Instalar dependencias se nao existirem
if not exist "node_modules\" (
    echo [*] Instalando bibliotecas necessarias pela primeira vez...
    call npm install
    if %errorlevel% neq 0 (
        echo [ERRO] Falha ao instalar dependencias do projeto.
        pause
        exit /b
    )
)

echo.
echo [*] Iniciando Servidor Local na porta 3000...
echo [*] Transmissao OSC via UDP ativa na rede local.
echo.

:: Abrir navegador automaticamente
start "" http://localhost:3000

:: Iniciar servidor
call npm run dev
pause
