// Règle demandée par Louis (déc. 2026) : une facture fournisseur ne peut
// être rattachée qu'à une commande déjà « Validée ». Une commande encore en
// « Brouillon » n'est pas un engagement : la facture qui arrive dessus
// (ex. BOLMIN PROFILS sur PP-XPOBERCY-001) doit attendre que la commande
// soit validée dans le projet, sinon le suivi des achats se perd.
// Une facture sans commande (petites dépenses : Amazon, hôtel...) reste
// possible.
//
// Appliqué partout où une facture fournisseur est créée ou rattachée à une
// commande : Boîte de réception (BoiteReceptionFactures.jsx) et onglet
// Factures frs d'un projet (ProjetDetail.jsx, ajout et modification).

export const estCommandeValidee = c => c?.statut === 'Validée'

// Message expliquant pourquoi la facture ne peut pas être rattachée à cette
// commande, ou null si c'est possible (pas de commande, ou commande validée).
export function blocageCommande(commande) {
  if (!commande || estCommandeValidee(commande)) return null
  const nom = commande.numero || commande.description || 'choisie'
  if (commande.statut === 'Annulée') {
    return 'La commande ' + nom + ' est annulée : une facture ne peut pas y être rattachée. Choisis une autre commande, ou réactive-la dans le projet si c\'est une erreur.'
  }
  return 'La commande ' + nom + ' n\'est pas encore validée (statut « ' + (commande.statut || 'Brouillon') + ' »). Valide-la d\'abord dans le projet (onglet Commandes), puis reviens valider la facture.'
}

// Libellé court ajouté à une commande dans les listes de choix.
export function mentionStatutCommande(commande) {
  if (!commande || estCommandeValidee(commande)) return ''
  return commande.statut === 'Annulée' ? ' (annulée)' : ' (' + (commande.statut || 'Brouillon').toLowerCase() + ' — à valider)'
}
