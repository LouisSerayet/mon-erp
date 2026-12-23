-- Mise en standby d'un projet (demandé par Louis, déc. 2026) : mettre un
-- projet de côté sans le supprimer. Date de mise en standby, vide si le
-- projet est actif. Le statut du projet n'est pas modifié, pour qu'il
-- reprenne exactement à l'étape où il s'était arrêté — voir
-- src/lib/standby.js. Aucun projet existant n'est modifié.
alter table projets add column if not exists standby_depuis timestamptz;
