import {
  Badge,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@kit/ui'
import { memo } from 'react'
import type { Messages } from '../messages/fr'

export type TaskRow = {
  id: string
  title: string
  stageId: string
  visibility: 'internal' | 'shared'
}

type Props = {
  tasks: TaskRow[] | undefined
  selectedId: string | null
  onSelect: (id: string) => void
  stageLabel: (id: string) => string
  m: Messages
}

export const TaskList = memo(function TaskList({
  tasks,
  selectedId,
  onSelect,
  stageLabel,
  m,
}: Props) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{m.tasksList}</CardTitle>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{m.taskTitle}</TableHead>
              <TableHead>{m.taskStage}</TableHead>
              <TableHead>{m.taskVisibility}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {tasks?.map((t) => (
              <TableRow
                key={t.id}
                data-state={selectedId === t.id ? 'selected' : undefined}
                className="cursor-pointer"
                tabIndex={0}
                aria-selected={selectedId === t.id}
                onClick={() => onSelect(t.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    onSelect(t.id)
                  }
                }}
              >
                <TableCell className="font-medium">{t.title}</TableCell>
                <TableCell>{stageLabel(t.stageId)}</TableCell>
                <TableCell>
                  <Badge variant={t.visibility === 'internal' ? 'secondary' : 'default'}>
                    {t.visibility === 'internal'
                      ? m.taskVisibilityInternal
                      : m.taskVisibilityShared}
                  </Badge>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  )
})
