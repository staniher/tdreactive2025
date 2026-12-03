// =====================================================================
//  server.js : le serveur du TD2 "UAC Score en direct"
//  Express   -> sert les pages web et l'API (HTTP)
//  Socket.IO -> pousse chaque changement de score aux spectateurs (WebSocket)
//  SQLite    -> garde les équipes, les matchs et les événements (fichier uac_score.db)
// =====================================================================

const express = require('express');                             // bibliothèque pour créer le serveur web et les routes
const http = require('http');                                   // module Node.js qui crée le serveur HTTP de base
const path = require('path');                                   // module Node.js pour construire des chemins de fichiers
const { Server } = require('socket.io');                        // classe Server de Socket.IO (le temps réel)
const { run, get, all, initialiser } = require('./db');         // nos fonctions de base de données (fichier db.js)

const app = express();                                          // crée l'application Express
const serveur = http.createServer(app);                         // crée le serveur HTTP qui utilise Express
const io = new Server(serveur);                                 // branche Socket.IO sur ce même serveur
const PORT = process.env.PORT || 3000;                          // port d'écoute : 3000 par défaut
const CODE_ADMIN = process.env.CODE_ADMIN || 'uac2026';         // code secret de la table de marque (à changer !)

app.use(express.json());                                        // permet de lire le JSON envoyé par les pages (req.body)
app.use(express.static(path.join(__dirname, 'public')));        // sert automatiquement tout le dossier public/ (HTML, CSS, JS)

// ---------------------------------------------------------------------
//  Constantes du jeu
// ---------------------------------------------------------------------

const EN_JEU = ['MT1', 'MT2'];                                  // statuts où le chronomètre tourne
const EN_DIRECT = ['MT1', 'PAUSE', 'MT2'];                      // statuts affichés comme "EN DIRECT"
const SUIVANT = {                                               // quel statut vient après quel statut
  A_VENIR: 'MT1',                                               // à venir -> 1re mi-temps (coup d'envoi)
  MT1: 'PAUSE',                                                 // 1re mi-temps -> pause de la mi-temps
  PAUSE: 'MT2',                                                 // pause -> 2e mi-temps (reprise)
  MT2: 'TERMINE'                                                // 2e mi-temps -> match terminé
};                                                              // fin de la table des transitions
const EVENEMENT_AUTO = {                                        // événement ajouté automatiquement à chaque changement de statut
  MT1: 'COUP_ENVOI',                                            // passage en MT1 = coup d'envoi
  PAUSE: 'MI_TEMPS',                                            // passage en PAUSE = mi-temps
  MT2: 'REPRISE',                                               // passage en MT2 = reprise
  TERMINE: 'FIN'                                                // passage en TERMINE = fin du match
};                                                              // fin de la table
const TYPES_MANUELS = ['BUT', 'CARTON_JAUNE', 'CARTON_ROUGE'];  // événements que l'arbitre peut saisir lui-même

// ---------------------------------------------------------------------
//  Fonctions utiles
// ---------------------------------------------------------------------

function route(fonction) {                                      // "enveloppe" une route async pour attraper ses erreurs
  return (req, res) => {                                        // renvoie une route Express normale
    fonction(req, res).catch((err) => {                         // si la Promise de la route échoue...
      console.error(err);                                       // ...on affiche l'erreur dans le terminal
      res.status(500).json({ erreur: 'Erreur interne du serveur' }); // ...et on prévient le navigateur
    });                                                         // fin du catch
  };                                                            // fin de la route renvoyée
}                                                               // fin de la fonction route

function verifierAdmin(req, res, suite) {                       // "middleware" : vérifie le code admin avant certaines routes
  if (req.get('x-code-admin') === CODE_ADMIN) return suite();   // bon code -> on laisse passer vers la route
  res.status(401).json({ erreur: 'Code administrateur incorrect' }); // mauvais code -> refus (401 = non autorisé)
}                                                               // fin du middleware

function minuteActuelle(match) {                                // calcule la minute de jeu d'un match
  if (!EN_JEU.includes(match.statut) || !match.debut_periode) return null; // pas de minute si le chrono ne tourne pas
  const ecoule = Math.floor((Date.now() - match.debut_periode) / 60000);  // minutes écoulées depuis le début de la période
  return match.minute_base + ecoule + 1;                        // 1re MT : 0 + écoulé + 1 ; 2e MT : 45 + écoulé + 1
}                                                               // fin de la fonction

const SQL_MATCH = `
  SELECT m.*,
         d.nom AS nom_dom, d.sigle AS sigle_dom, d.couleur AS couleur_dom,
         e.nom AS nom_ext, e.sigle AS sigle_ext, e.couleur AS couleur_ext
  FROM matchs m
  JOIN equipes d ON d.id = m.equipe_dom
  JOIN equipes e ON e.id = m.equipe_ext`;                       // requête de base : un match + les noms/couleurs des 2 équipes

async function matchComplet(id) {                               // renvoie un match avec tous ses événements
  const match = await get(SQL_MATCH + ' WHERE m.id = ?', [id]); // lit le match demandé
  if (!match) return null;                                      // match introuvable -> null
  match.evenements = await all(                                 // ajoute la liste de ses événements...
    'SELECT * FROM evenements WHERE match_id = ? ORDER BY id ASC', [id] // ...dans l'ordre où ils ont eu lieu
  );                                                            // fin de la requête
  match.heure_serveur = Date.now();                             // heure du serveur : le navigateur s'en sert pour caler son chrono
  return match;                                                 // renvoie le match complet
}                                                               // fin de la fonction

async function calculerClassement() {                           // calcule le classement à partir des matchs terminés
  const equipes = await all('SELECT * FROM equipes');           // toutes les équipes
  const matchs = await all("SELECT * FROM matchs WHERE statut = 'TERMINE'"); // seulement les matchs finis
  const table = {};                                             // une ligne de classement par équipe
  for (const e of equipes) {                                    // pour chaque équipe...
    table[e.id] = { id: e.id, nom: e.nom, sigle: e.sigle, couleur: e.couleur, // ...son identité
      j: 0, g: 0, n: 0, p: 0, bp: 0, bc: 0, diff: 0, pts: 0 };  // ...et ses compteurs à zéro (joués, gagnés, nuls, perdus, buts pour/contre)
  }                                                             // fin de la boucle
  for (const m of matchs) {                                     // pour chaque match terminé...
    const d = table[m.equipe_dom], x = table[m.equipe_ext];     // ...les lignes des deux équipes
    d.j++; x.j++;                                               // chacune a joué un match de plus
    d.bp += m.score_dom; d.bc += m.score_ext;                   // buts marqués / encaissés par l'équipe à domicile
    x.bp += m.score_ext; x.bc += m.score_dom;                   // buts marqués / encaissés par l'équipe à l'extérieur
    if (m.score_dom > m.score_ext) { d.g++; x.p++; d.pts += 3; } // victoire à domicile : 3 points
    else if (m.score_dom < m.score_ext) { x.g++; d.p++; x.pts += 3; } // victoire à l'extérieur : 3 points
    else { d.n++; x.n++; d.pts += 1; x.pts += 1; }              // match nul : 1 point chacun
  }                                                             // fin de la boucle
  const lignes = Object.values(table);                          // transforme l'objet en tableau
  lignes.forEach((l) => { l.diff = l.bp - l.bc; });             // différence de buts
  lignes.sort((a, b) => b.pts - a.pts || b.diff - a.diff || b.bp - a.bp); // tri : points, puis différence, puis buts marqués
  return lignes;                                                // renvoie le classement trié
}                                                               // fin de la fonction

async function diffuserMatch(id) {                              // envoie la nouvelle version d'un match à TOUS les navigateurs
  const match = await matchComplet(id);                         // relit le match à jour
  io.emit('match_maj', match);                                  // ÉVÉNEMENT temps réel : "ce match a changé"
  if (match.statut === 'TERMINE') {                             // si le match vient de se terminer...
    io.emit('classement_maj', await calculerClassement());      // ...on pousse aussi le nouveau classement
  }                                                             // fin du if
  return match;                                                 // renvoie le match (pour la réponse HTTP)
}                                                               // fin de la fonction

// ---------------------------------------------------------------------
//  Routes publiques (lecture) : tout le monde peut les appeler
// ---------------------------------------------------------------------

app.get('/api/equipes', route(async (req, res) => {             // GET /api/equipes : liste des équipes
  res.json(await all('SELECT * FROM equipes ORDER BY nom'));    // renvoie les équipes triées par nom
}));                                                            // fin de la route

app.get('/api/matchs', route(async (req, res) => {              // GET /api/matchs : liste des matchs
  const matchs = await all(SQL_MATCH + ` ORDER BY
    CASE WHEN m.statut IN ('MT1','PAUSE','MT2') THEN 0 WHEN m.statut = 'A_VENIR' THEN 1 ELSE 2 END,
    m.date_prevue`);                                            // en direct d'abord, puis à venir, puis terminés
  const heure = Date.now();                                     // heure actuelle du serveur
  matchs.forEach((m) => { m.heure_serveur = heure; });          // on la joint à chaque match (calage du chrono)
  res.json(matchs);                                             // renvoie la liste
}));                                                            // fin de la route

app.get('/api/matchs/:id', route(async (req, res) => {          // GET /api/matchs/5 : détail d'un match
  const match = await matchComplet(req.params.id);              // lit le match et ses événements
  if (!match) return res.status(404).json({ erreur: 'Match introuvable' }); // 404 = n'existe pas
  res.json(match);                                              // renvoie le match complet
}));                                                            // fin de la route

app.get('/api/classement', route(async (req, res) => {          // GET /api/classement : le classement
  res.json(await calculerClassement());                         // calcule et renvoie le classement
}));                                                            // fin de la route

// ---------------------------------------------------------------------
//  Routes de la table de marque (écriture) : protégées par le code admin
// ---------------------------------------------------------------------

app.post('/api/verifier-code', verifierAdmin, (req, res) => {   // POST /api/verifier-code : la page admin teste le code
  res.json({ ok: true });                                       // si on arrive ici, le code est bon
});                                                             // fin de la route

app.post('/api/equipes', verifierAdmin, route(async (req, res) => { // POST /api/equipes : ajouter une équipe
  const nom = String(req.body.nom || '').trim();                // nom complet saisi
  const sigle = String(req.body.sigle || '').trim().toUpperCase().slice(0, 4); // sigle en majuscules, 4 lettres max
  const couleur = /^#[0-9a-fA-F]{6}$/.test(req.body.couleur) ? req.body.couleur : '#1d4e89'; // couleur valide ou bleu par défaut
  if (!nom || !sigle) return res.status(400).json({ erreur: 'Nom et sigle obligatoires' }); // 400 = données invalides
  try {                                                         // l'insertion peut échouer si le nom existe déjà
    const r = await run('INSERT INTO equipes (nom, sigle, couleur) VALUES (?, ?, ?)', [nom, sigle, couleur]); // insertion
    io.emit('equipes_maj');                                     // prévient les pages que la liste des équipes a changé
    res.status(201).json({ id: r.id, nom, sigle, couleur });    // 201 = créé
  } catch (err) {                                               // en cas d'erreur...
    res.status(400).json({ erreur: 'Cette équipe existe déjà' }); // ...on suppose un doublon (contrainte UNIQUE)
  }                                                             // fin du try/catch
}));                                                            // fin de la route

app.post('/api/matchs', verifierAdmin, route(async (req, res) => { // POST /api/matchs : programmer un match
  const dom = Number(req.body.equipe_dom);                      // id de l'équipe à domicile
  const ext = Number(req.body.equipe_ext);                      // id de l'équipe à l'extérieur
  if (!dom || !ext || dom === ext) {                            // il faut deux équipes différentes
    return res.status(400).json({ erreur: 'Choisis deux équipes différentes' }); // sinon refus
  }                                                             // fin du if
  const lieu = String(req.body.lieu || 'Terrain de l\'UAC').trim(); // lieu du match (valeur par défaut)
  const date = String(req.body.date_prevue || new Date().toISOString()); // date/heure prévue
  const r = await run('INSERT INTO matchs (equipe_dom, equipe_ext, lieu, date_prevue) VALUES (?, ?, ?, ?)', [dom, ext, lieu, date]); // insertion
  res.status(201).json(await diffuserMatch(r.id));              // diffuse le nouveau match et le renvoie
}));                                                            // fin de la route

app.post('/api/matchs/:id/statut', verifierAdmin, route(async (req, res) => { // POST : passer à l'étape suivante du match
  const match = await get('SELECT * FROM matchs WHERE id = ?', [req.params.id]); // lit le match
  if (!match) return res.status(404).json({ erreur: 'Match introuvable' }); // n'existe pas
  const nouveau = SUIVANT[match.statut];                        // statut suivant dans l'ordre logique
  if (!nouveau) return res.status(400).json({ erreur: 'Le match est déjà terminé' }); // rien après TERMINE
  const debut = EN_JEU.includes(nouveau) ? Date.now() : null;   // le chrono redémarre au début de chaque mi-temps
  const base = nouveau === 'MT2' ? 45 : 0;                      // la 2e mi-temps commence à la 45e minute
  const minute = minuteActuelle(match);                         // minute au moment du changement (pour l'événement)
  await run('UPDATE matchs SET statut = ?, debut_periode = ?, minute_base = ? WHERE id = ?', [nouveau, debut, base, match.id]); // mise à jour
  await run('INSERT INTO evenements (match_id, type, minute, cree_le) VALUES (?, ?, ?, ?)', // ajoute l'événement automatique...
    [match.id, EVENEMENT_AUTO[nouveau], nouveau === 'MT2' ? 46 : (nouveau === 'MT1' ? 1 : minute), new Date().toISOString()]); // ...avec sa minute
  res.json(await diffuserMatch(match.id));                      // diffuse et renvoie le match à jour
}));                                                            // fin de la route

app.post('/api/matchs/:id/evenements', verifierAdmin, route(async (req, res) => { // POST : but ou carton
  const match = await get('SELECT * FROM matchs WHERE id = ?', [req.params.id]); // lit le match
  if (!match) return res.status(404).json({ erreur: 'Match introuvable' }); // n'existe pas
  if (!EN_JEU.includes(match.statut)) {                         // on ne saisit un but/carton que pendant le jeu
    return res.status(400).json({ erreur: 'Le match n\'est pas en cours de jeu' }); // sinon refus
  }                                                             // fin du if
  const type = req.body.type;                                   // BUT, CARTON_JAUNE ou CARTON_ROUGE
  const equipe = Number(req.body.equipe_id);                    // équipe concernée
  const joueur = String(req.body.joueur || '').trim().slice(0, 60); // nom du joueur (facultatif, 60 caractères max)
  if (!TYPES_MANUELS.includes(type)) return res.status(400).json({ erreur: 'Type d\'événement inconnu' }); // type invalide
  if (equipe !== match.equipe_dom && equipe !== match.equipe_ext) { // l'équipe doit jouer ce match
    return res.status(400).json({ erreur: 'Cette équipe ne joue pas ce match' }); // sinon refus
  }                                                             // fin du if
  const minute = minuteActuelle(match);                         // minute de jeu actuelle
  await run('INSERT INTO evenements (match_id, type, equipe_id, joueur, minute, cree_le) VALUES (?, ?, ?, ?, ?, ?)', // enregistre l'événement...
    [match.id, type, equipe, joueur || null, minute, new Date().toISOString()]); // ...avec ses informations
  if (type === 'BUT') {                                         // si c'est un but...
    const colonne = equipe === match.equipe_dom ? 'score_dom' : 'score_ext'; // ...quel score augmenter
    await run(`UPDATE matchs SET ${colonne} = ${colonne} + 1 WHERE id = ?`, [match.id]); // ...+1 (colonne choisie par nous, pas par l'utilisateur)
  }                                                             // fin du if
  res.status(201).json(await diffuserMatch(match.id));          // diffuse et renvoie le match à jour
}));                                                            // fin de la route

app.delete('/api/matchs/:id/evenements/dernier', verifierAdmin, route(async (req, res) => { // DELETE : annuler la dernière saisie
  const match = await get('SELECT * FROM matchs WHERE id = ?', [req.params.id]); // lit le match
  if (!match) return res.status(404).json({ erreur: 'Match introuvable' }); // n'existe pas
  const ev = await get(                                         // cherche le dernier but/carton saisi...
    `SELECT * FROM evenements WHERE match_id = ? AND type IN ('BUT','CARTON_JAUNE','CARTON_ROUGE') ORDER BY id DESC LIMIT 1`,
    [match.id]                                                  // ...pour ce match
  );                                                            // fin de la requête
  if (!ev) return res.status(400).json({ erreur: 'Rien à annuler' }); // aucun événement manuel
  await run('DELETE FROM evenements WHERE id = ?', [ev.id]);    // supprime l'événement
  if (ev.type === 'BUT') {                                      // si c'était un but...
    const colonne = ev.equipe_id === match.equipe_dom ? 'score_dom' : 'score_ext'; // ...quel score diminuer
    await run(`UPDATE matchs SET ${colonne} = MAX(${colonne} - 1, 0) WHERE id = ?`, [match.id]); // ...-1 sans descendre sous 0
  }                                                             // fin du if
  res.json(await diffuserMatch(match.id));                      // diffuse et renvoie le match corrigé
}));                                                            // fin de la route

// ---------------------------------------------------------------------
//  Socket.IO : suivi des connexions
// ---------------------------------------------------------------------

io.on('connection', (socket) => {                               // à chaque navigateur qui se connecte...
  io.emit('spectateurs', io.engine.clientsCount);               // ...on envoie à tous le nombre de connectés
  socket.on('disconnect', () => {                               // quand ce navigateur part...
    io.emit('spectateurs', io.engine.clientsCount);             // ...on renvoie le nouveau nombre
  });                                                           // fin de l'écouteur disconnect
});                                                             // fin de l'écouteur connection

// ---------------------------------------------------------------------
//  Démarrage
// ---------------------------------------------------------------------

initialiser()                                                   // crée les tables (Promise)...
  .then(() => {                                                 // ...puis, quand c'est prêt...
    serveur.listen(PORT, () => {                                // ...démarre l'écoute sur le port
      console.log(`UAC Score en direct : http://localhost:${PORT}`);            // adresse de la page publique
      console.log(`Table de marque     : http://localhost:${PORT}/admin.html`); // adresse de la page admin
    });                                                         // fin de listen
  })                                                            // fin du then
  .catch((err) => {                                             // si la base n'a pas pu être préparée...
    console.error('Impossible de préparer la base :', err);     // ...on affiche l'erreur
    process.exit(1);                                            // ...et on arrête le programme
  });                                                           // fin du catch
