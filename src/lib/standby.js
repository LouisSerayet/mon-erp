// Mise en standby d'un projet (demandé par Louis, déc. 2026, voir
// sql/projet_standby_migration.sql) : mettre un projet de côté sans le
// supprimer ni le marquer perdu.
//
// Le standby est une date (projets.standby_depuis) posée PAR-DESSUS le
// statut, et non une valeur de `statut` : un projet signé garde ainsi son
// montant signé, ses avenants et son reste à facturer (voir estSigne dans
// lib/avenants.js), et reprend exactement à l'étape où il s'était arrêté.
// À l'écran, il s'affiche comme un statut à part entière : « Standby ».

export const STANDBY = 'Standby'

const STATUTS_TERMINES = ['Clôturé', 'Perdu']

// Un projet clôturé ou perdu ne peut pas être en standby.
export const peutEtreEnStandby = projet => !!projet && !STATUTS_TERMINES.includes(projet.statut)

export const enStandby = projet => peutEtreEnStandby(projet) && !!projet.standby_depuis

// Statut à montrer dans les listes et les filtres.
export const statutAffiche = projet => (enStandby(projet) ? STANDBY : projet?.statut)
