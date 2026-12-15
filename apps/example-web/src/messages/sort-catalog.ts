export type SortMessages = {
  tableSortHint: string
  tableSortAscending: string
  tableSortDescending: string
  tableSortNone: string
  tableSortPriority: string
}

export const sortEn: SortMessages = {
  tableSortHint: 'Click to sort',
  tableSortAscending: 'Sorted ascending',
  tableSortDescending: 'Sorted descending',
  tableSortNone: 'Not sorted',
  tableSortPriority: 'Sort priority {priority}',
}

export const sortFr: SortMessages = {
  tableSortHint: 'Cliquer pour trier',
  tableSortAscending: 'Tri croissant',
  tableSortDescending: 'Tri décroissant',
  tableSortNone: 'Non trié',
  tableSortPriority: 'Priorité de tri {priority}',
}
