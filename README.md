# TD2 – UAC Score en direct

Application de score en direct (façon Google) pour les matchs des équipes de l'Université de l'Assomption au Congo.

## Lancer

```bash
cd uac_score
npm install          # télécharge express, socket.io et sqlite3 dans node_modules/
node server.js       # démarre le serveur (laisser la fenêtre ouverte)
```

- Spectateurs : http://localhost:3000
- Table de marque : http://localhost:3000/admin.html (code par défaut : `uac2026`)

Changer le code (Windows) : `set CODE_ADMIN=monCode` puis `node server.js`.

## Fichiers

| Fichier                                     | Rôle                                                        |
|---------------------------------------------|-------------------------------------------------------------|
| `server.js`                                 | serveur : routes HTTP, règles du match, diffusion Socket.IO |
| `db.js`                                     | base SQLite : tables, équipes d'exemple, fonctions async    |
| `public/index.html` + `public/js/public.js` | page des spectateurs                                        |
| `public/admin.html` + `public/js/admin.js`  | table de marque (arbitre)                                   |
| `public/js/commun.js`                       | fonctions partagées (chrono, libellés)                      |
| `public/css/style.css`                      | apparence                                                   |
| `uac_score.db`                              | créé automatiquement au premier lancement                   |

Remarque : `package.json` ne contient pas de commentaires, car le format JSON ne les autorise pas.
Les équipes d'exemple créées au premier lancement sont à remplacer par les vraies équipes de l'UAC.
