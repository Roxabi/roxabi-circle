# Vision — Roxabi Circle

## Intent

Créer un **cercle fermé** de gens **très tech côté IA**, avec une ADN **open source et partage**. Pas un serveur Discord générique « AI hype » : un filtre d’entrée qui prouve que la personne **produit du code public**, s’intéresse à l’IA (comme sujet ou comme outil), et est active.

## Pourquoi GitHub comme porte

- preuve d’identité (OAuth) → ce profil est bien le leur
- signal de contribution réelle (public)
- aligné avec l’ADN annoncé (« Préparez vos github »)
- scorable sans subjectivité humaine au premier filtre

## Proposition de valeur

| Pour le membre                             | Pour le cercle                 |
| ------------------------------------------ | ------------------------------ |
| pair-group de haut niveau, gratuit         | densité de conversation élevée |
| lives 1–2 sem, sujets techniques durs      | moins de noise / tourists      |
| confrontation de croyances, stack, harness | bar d’entrée crédible (OSS)    |

## Positionnement

- **C’est** : cercle d’experts / builders IA + OSS
- **Ce n’est pas** : cours, job board, crypto-community, support no-code
- **Ton** : direct, technique, humble, anti-hype

## Gouvernance (évolution)

1. **MVP** — scoring auto accept/reject + opérateur (override manuel)
2. **P2P** — membres existants peuvent parrainer / second vote si borderline
3. **Teams** — si scale : équipes thématiques (harness, MCP, product AI, …)

## Exemples de sujets (canon)

- harness custom
- workflows & automatisations métier
- stack chatbot dans un SaaS
- knowledge bases & intégrations
- MCP et plugins
- optimiser le dev sous IA

## Règles d’entrée (produit)

1. Compte GitHub **réel** prouvé par OAuth
2. **PR d’entrée** sur le repo dédié → **unlock** du scoring (D11)
3. Score ≥ **65** (config D1) → rôle `member` auto
4. Score < 65 → DM refus : **score numérique only** dans le message ; algo **open** dans le repo
5. Re-apply : **48h** après le 1er refus, puis **tous les 15 jours**
6. Cas edge / privé only → reject + **`#appeal`** (pas de hardFail âge)
7. Langue bot / DMs / admin : **FR**
8. Repo monorepo **public AGPL** ; admin + MCP ops dans le MVP

Détail figé : [`decisions.md`](./decisions.md).

## Messages d’origine (essence)

> Ça vous tente de rejoindre un cercle fermé d’expert en IA ?  
> Juste un groupe de pur technique, que des gens brillants, pour du partage…  
> 100% gratuit, validation à l’entrée…  
> ADN autour de l’opensource et du partage. Préparez vos github.

## Open product questions

Voir [`open-questions.md`](./open-questions.md) (calibration scoring + post-launch).
