# Verblyx — SOL edition

Desk SOL en direct (graphique TradingView, carnet d'ordres, trades, IA Groq), construit pour Solana. Pas de trading, pas de wallet.

## Déploiement (Vercel)
1. Mets ce dossier sur GitHub (Root Directory = le dossier qui contient `index.html`).
2. Importe le repo dans Vercel.
3. Variables d'environnement : `GROQ_API_KEY` (obligatoire), `CHAT_DAILY_LIMIT` (optionnel, 20 par défaut), `UPSTASH_REDIS_REST_URL` et `UPSTASH_REDIS_REST_TOKEN` (optionnel, pour une limite fiable).
4. Redéploie après chaque changement de variable.

## CA
Dans `index.html`, cherche `const VERBLYX_CA='';` et colle l'adresse entre les guillemets.
