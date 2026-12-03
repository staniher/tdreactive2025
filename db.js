// =====================================================================
//  db.js : tout ce qui concerne la base de données SQLite
// =====================================================================

const path = require('path');                                   // module Node.js pour construire des chemins de fichiers
const sqlite3 = require('sqlite3').verbose();                   // bibliothèque SQLite ; verbose() donne des messages d'erreur plus clairs

const fichier = path.join(__dirname, 'uac_score.db');           // chemin complet du fichier de base (créé automatiquement s'il n'existe pas)
const db = new sqlite3.Database(fichier);                       // ouvre (ou crée) la base de données

// ---------------------------------------------------------------------
//  Petites fonctions "Promise" : elles permettent d'utiliser async/await
//  au lieu des callbacks de sqlite3 (voir le cours, partie 2)
// ---------------------------------------------------------------------

function run(sql, params = []) {                                // exécute une requête qui MODIFIE la base (INSERT, UPDATE, DELETE)
  return new Promise((resolve, reject) => {                     // on fabrique une Promise
    db.run(sql, params, function (err) {                        // sqlite3 appelle ce callback quand la requête est finie
      if (err) return reject(err);                              // en cas d'erreur : la Promise est rejetée
      resolve({ id: this.lastID, changes: this.changes });      // sinon : on renvoie l'id créé et le nombre de lignes modifiées
    });                                                         // fin du callback de db.run
  });                                                           // fin de la Promise
}                                                               // fin de la fonction run

function get(sql, params = []) {                                // exécute une requête qui LIT une seule ligne
  return new Promise((resolve, reject) => {                     // on fabrique une Promise
    db.get(sql, params, (err, ligne) => {                       // callback appelé avec la ligne trouvée (ou undefined)
      if (err) return reject(err);                              // erreur : Promise rejetée
      resolve(ligne);                                           // succès : on renvoie la ligne
    });                                                         // fin du callback
  });                                                           // fin de la Promise
}                                                               // fin de la fonction get

function all(sql, params = []) {                                // exécute une requête qui LIT plusieurs lignes
  return new Promise((resolve, reject) => {                     // on fabrique une Promise
    db.all(sql, params, (err, lignes) => {                      // callback appelé avec un tableau de lignes
      if (err) return reject(err);                              // erreur : Promise rejetée
      resolve(lignes);                                          // succès : on renvoie le tableau
    });                                                         // fin du callback
  });                                                           // fin de la Promise
}                                                               // fin de la fonction all

// ---------------------------------------------------------------------
//  Création des tables (seulement si elles n'existent pas encore)
// ---------------------------------------------------------------------

async function initialiser() {                                  // fonction asynchrone appelée au démarrage du serveur
  await run('PRAGMA foreign_keys = ON');                        // active la vérification des liens entre tables

  await run(`CREATE TABLE IF NOT EXISTS equipes (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    nom     TEXT NOT NULL UNIQUE,
    sigle   TEXT NOT NULL,
    couleur TEXT NOT NULL DEFAULT '#1d4e89'
  )`);                                                          // table des équipes : nom complet, sigle court (3-4 lettres), couleur du maillot

  await run(`CREATE TABLE IF NOT EXISTS matchs (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    equipe_dom    INTEGER NOT NULL REFERENCES equipes(id),
    equipe_ext    INTEGER NOT NULL REFERENCES equipes(id),
    score_dom     INTEGER NOT NULL DEFAULT 0,
    score_ext     INTEGER NOT NULL DEFAULT 0,
    statut        TEXT NOT NULL DEFAULT 'A_VENIR',
    lieu          TEXT,
    date_prevue   TEXT,
    debut_periode INTEGER,
    minute_base   INTEGER NOT NULL DEFAULT 0
  )`);                                                          // table des matchs : les 2 équipes, le score, le statut et de quoi calculer la minute

  await run(`CREATE TABLE IF NOT EXISTS evenements (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    match_id  INTEGER NOT NULL REFERENCES matchs(id) ON DELETE CASCADE,
    type      TEXT NOT NULL,
    equipe_id INTEGER REFERENCES equipes(id),
    joueur    TEXT,
    minute    INTEGER,
    cree_le   TEXT NOT NULL
  )`);                                                          // table des événements : but, carton, début, fin... avec le joueur et la minute

  const nb = await get('SELECT COUNT(*) AS n FROM equipes');    // compte les équipes déjà enregistrées
  if (nb.n === 0) {                                             // si la base est vide (premier lancement)...
    const exemples = [                                          // ...on ajoute des équipes d'exemple (à remplacer par les vraies équipes de l'UAC)
      ["Faculté de Sciences Psychologiques et de l'Education", 'FSPE', '#1d4e89'], // exemple d'équipe n°1
      ["Faculté de Sciences de l'Homme et de la Société", 'FSHS', '#8e1b1b'],     // exemple d'équipe n°2
      ['Faculté de Sciences Économiques et de Gestion', 'FSEG', '#1b7a3e'],   // exemple d'équipe n°3
      ['Faculté de Sciences Agronomiques et Environnement', 'FSEG', '#1b7a3e'],   // exemple d'équipe n°4
      ['Faculté de Sciences et Technologie', 'FST', '#6b3fa0']                // exemple d'équipe n°5
    ];                                                          // fin de la liste d'exemples
    for (const [nom, sigle, couleur] of exemples) {             // pour chaque équipe d'exemple...
      await run('INSERT INTO equipes (nom, sigle, couleur) VALUES (?, ?, ?)', [nom, sigle, couleur]); // ...on l'insère dans la table
    }                                                           // fin de la boucle
    console.log('Équipes d\'exemple ajoutées (modifiables depuis la page admin)'); // message dans le terminal
  }                                                             // fin du if
}                                                               // fin de la fonction initialiser

module.exports = { db, run, get, all, initialiser };            // rend ces fonctions utilisables dans server.js
