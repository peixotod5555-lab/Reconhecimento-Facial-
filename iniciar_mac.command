#!/bin/bash
cd "$(dirname "$0")"

echo "==================================================="
echo "  INICIALIZANDO SISTEMA BIOMETRICO LOCAL & OSC"
echo "==================================================="
echo ""

if ! command -v node &> /dev/null; then
    echo "[ERRO] Node.js não foi encontrado!"
    echo "Baixe e instale o Node.js LTS em: https://nodejs.org"
    echo ""
    read -p "Pressione Enter para sair..."
    exit 1
fi

if [ ! -d "node_modules" ]; then
    echo "[*] Instalando dependências do projeto..."
    npm install
fi

echo ""
echo "[*] Abrindo navegador em http://localhost:3000..."
(sleep 2 && open "http://localhost:3000") &

echo "[*] Iniciando servidor Node.js..."
npm run dev
