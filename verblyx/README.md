# Verblyx — marché de conviction sur HYPE-PERP (Hyperliquid)

Un seul marché : **HYPE-PERP**. Les autres paires ne sont ni affichées ni tradables, et l'IA ne parle que de HYPE.

Site statique + fonctions Vercel. Aucune étape de build.

```
index.html          le site (accueil, terminal, markets, docs, chat IA)
lib/ethers.umd.min.js   ethers v6 (signatures)
lib/hl-sign.js      signature des actions Hyperliquid (vérifiée contre le SDK Python officiel)
api/chat.js         chat IA via Groq + limite de questions par utilisateur
api/hl.js           relais de secours vers l'API info d'Hyperliquid
api/exchange.js     relais de secours vers l'API exchange (transmet la requête déjà signée)
vercel.json         durée max de la fonction chat
.env.example        variables à définir sur Vercel
```

## Variables d'environnement (Vercel → Settings → Environment Variables)

| Nom | Obligatoire | Rôle |
|---|---|---|
| `GROQ_API_KEY` | oui | clé gratuite créée sur console.groq.com/keys |
| `GROQ_MODEL` | non | modèle Groq, par défaut `openai/gpt-oss-120b` (repli automatique sur `openai/gpt-oss-20b`) |
| `CHAT_DAILY_LIMIT` | non | questions par utilisateur et par jour, par défaut 20 |
| `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` | recommandé | compteur fiable de la limite (Upstash Redis, offre gratuite, via Vercel Marketplace → Upstash) |

Sans Upstash, la limite marche quand même, mais elle est gardée en mémoire par instance du serveur : elle peut se remettre à zéro quand Vercel redémarre la fonction.
La limite est comptée par adresse IP et par wallet connecté : on prend le plus élevé des deux. Elle repart à zéro à minuit UTC.

Après chaque changement de variable : **Deployments → … → Redeploy**.

## Wallet et trading (réel)

1. **Connect wallet** : Rabby, MetaMask ou tout wallet navigateur. Le bouton affiche l'adresse et la valeur du compte Hyperliquid (perps + USDC spot). Un clic ouvre le détail : valeur du compte, disponible pour trader, USDC spot, positions.
2. **Enable trading** : une signature dans le wallet approuve une clé de trading Verblyx (un « agent » Hyperliquid, comme sur l'app officielle). Cette clé peut passer et fermer des ordres, mais **ne peut pas retirer de fonds**. Elle est stockée dans le navigateur de l'utilisateur.
3. **Long / Short** : levier isolé, entrée au marché (IOC, 2 % de glissement max) et stop-loss au plancher envoyé en même temps. Le stop est placé avant la liquidation, donc la perte max ≈ 90 % de la marge. Une fenêtre de confirmation récapitule l'ordre avant l'envoi.
4. **Positions** : positions réelles du compte, PnL en direct, prix de liquidation, verrou de conviction. **Close** (deux clics) ferme au marché et annule le stop restant.

Il faut avoir déposé de l'USDC sur Hyperliquid (et l'avoir sur le compte Perps) pour pouvoir activer le trading et passer des ordres. L'ordre minimum est de 10 $ de notionnel.

Le verrou de conviction (durée, score) est suivi par Verblyx dans le navigateur. Les frais de doute ne sont pas prélevés pendant la bêta : il faudra un contrat ou un vault Verblyx pour les appliquer.

## Frais Verblyx (vers 0xa076B9446A2BE5e4a6bCa5cff5f56574C21e6Fa1)

- **0,1 % automatique** sur chaque ordre (ouverture, stop, fermeture) via les *builder codes* Hyperliquid, le maximum autorisé sur les perps. L'utilisateur l'approuve une fois (2e signature de « Enable trading »).
- **Complément jusqu'à 1 % de la marge**, à l'ouverture et à la fermeture manuelle : transfert USDC signé par le wallet juste après l'exécution. Exemple : 100 $ de marge à 5× → 0,50 $ automatique + 0,50 $ transféré.
- À 10× et plus, le 0,1 % automatique dépasse déjà 1 % de la marge, donc aucun transfert n'est demandé.
- Si l'utilisateur refuse le transfert, la somme reste due et il ne peut pas ouvrir de nouvelle position avant de l'avoir payée (vérification côté navigateur).
- Un stop ou une liquidation ne déclenche que le 0,1 % automatique.
- **Obligatoire** : l'adresse qui reçoit les frais doit avoir au moins 100 USDC sur son compte perps Hyperliquid, sinon les ordres avec frais sont refusés.

## Fiabilité des prix

- Avant chaque ordre, le site relit le carnet d'ordres Hyperliquid (`l2Book`) : la taille, le stop et la limite sont calculés sur le meilleur prix vendeur (long) ou acheteur (short) à cet instant.
- Entrée : prix limite à 0,5 % maximum du meilleur prix, en IOC. Si le prix a bougé davantage, rien n'est acheté et un message le dit.
- Fermeture : 1 % maximum, même principe.
- Ordre refusé si l'écart acheteur/vendeur dépasse 1 %.
- Flux en direct surveillé : « Delayed » après 8 s sans mise à jour, reconnexion après 20 s, et trading bloqué tant que les prix ne sont pas frais (15 s).

## Données en temps réel

- `POST https://api.hyperliquid.xyz/info` : `metaAndAssetCtxs` (marchés), `candleSnapshot` (bougies), `clearinghouseState`, `spotClearinghouseState`, `openOrders` (compte, toutes les 5 s).
- WebSocket `wss://api.hyperliquid.xyz/ws` : `allMids`, `candle`, `activeAssetCtx`. Reconnexion automatique.

## Tester en local

Copie `.env.example` en `.env.local`, mets ta clé Groq, puis `npx vercel dev`.
