#!/bin/bash
# Double-clique ce fichier pour lancer la carte des territoires GTA V.
cd "$(dirname "$0")"
PORT=8000
echo "==============================================="
echo "  Carte GTA V — Territoires"
echo "  Ouverture sur http://localhost:$PORT"
echo "  (laisse cette fenêtre ouverte ; ferme-la pour arrêter)"
echo "==============================================="
python3 -m http.server $PORT >/dev/null 2>&1 &
SVPID=$!
sleep 1
open "http://localhost:$PORT/index.html"
trap "kill $SVPID 2>/dev/null" EXIT
wait $SVPID
