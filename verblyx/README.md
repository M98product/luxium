# Verblyx — marché de conviction sur Hyperliquid

Site statique + 2 fonctions Vercel. Aucune étape de build.

```
index.html      le site (accueil, terminal, markets, docs, chat IA)
api/chat.js     le chat Grok : récupère les données Hyperliquid en direct, appelle xAI, renvoie la réponse en streaming
api/hl.js       relais de secours vers api.hyperliquid.xyz (si le navigateur ne peut pas l'appeler directement)
vercel.json     durée max de la fonction chat (60 s)
.env.example    variables à définir sur Vercel
```

## Données en temps réel (Hyperliquid uniquement)

- `POST https://api.hyperliquid.xyz/info` `{"type":"metaAndAssetCtxs"}` → liste des perps, prix, funding, open interest, volume, levier max (rafraîchi toutes les 20 s).
- `POST .../info` `{"type":"candleSnapshot"}` → historique des bougies du graphique.
- WebSocket `wss://api.hyperliquid.xyz/ws` :
  - `allMids` → prix de tous les marchés en direct (tableaux, bande défilante, PnL des positions) ;
  - `candle` → bougie en cours du marché affiché ;
  - `activeAssetCtx` → funding / OI / volume du marché affiché.
- Reconnexion automatique, ping toutes les 30 s.

## Déployer sur Vercel

1. Mets ce dossier sur GitHub, puis sur vercel.com : **Add New → Project → Import**.
   Framework preset : **Other**. Pas de commande de build, dossier de sortie par défaut.
   (Ou en ligne de commande, depuis ce dossier : `npx vercel`.)
2. Connecte Grok :
   - soit via l'intégration **xAI** du Vercel Marketplace (elle ajoute `XAI_API_KEY` au projet) ;
   - soit en créant une clé sur console.x.ai et en l'ajoutant dans **Settings → Environment Variables** : `XAI_API_KEY`.
   - Optionnel : `XAI_MODEL` pour choisir le modèle (par défaut `grok-4.7`). Vérifie les noms disponibles sur docs.x.ai/developers/models.
3. Redéploie. Le chat du terminal répond avec les données live du marché affiché.

Test en local : copie `.env.example` en `.env.local`, mets ta clé, puis `npx vercel dev`.

## Ce que reçoit Grok à chaque question

Le serveur (pas le navigateur) va chercher sur Hyperliquid : le marché affiché (prix, variation 24 h, funding horaire, OI, premium, levier max), un résumé des bougies 1 h sur 48 h et de l'intervalle du graphique (plus haut/bas, EMA 9/21, volatilité, 8 dernières bougies), le top 10 par volume et les fundings extrêmes. Le navigateur ajoute le ticket en cours et les positions papier.
La clé xAI reste côté serveur, elle n'est jamais envoyée au navigateur.

## À savoir avant d'ouvrir au public

- Les ordres sont en **mode papier** (solde fictif de 10 000 USDC) : les prix sont réels, mais rien n'est envoyé sur Hyperliquid. Le vrai trading demandera la signature des ordres avec le wallet (API Exchange d'Hyperliquid).
- `/api/chat` est public et chaque question coûte des tokens xAI : active une limite de requêtes (Vercel Firewall → Rate limiting sur `/api/chat`) et un plafond de dépenses sur console.x.ai.
- Les liens X et GitHub du header et du footer pointent vers x.com et github.com : remplace-les par tes comptes dans `index.html`.
