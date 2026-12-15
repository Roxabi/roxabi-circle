import { type ReactNode, type RefObject, useRef, useState } from 'react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../ui/alert-dialog'

export type ConfirmationDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: ReactNode
  description: ReactNode
  children?: ReactNode
  labels: { confirm: string; cancel: string; pending: string }
  onConfirm: () => void | Promise<void>
  onError: (error: unknown) => void
  returnFocusRef?: RefObject<HTMLElement | null>
}

export function ConfirmationDialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  labels,
  onConfirm,
  onError,
  returnFocusRef,
}: ConfirmationDialogProps) {
  const [pending, setPending] = useState(false)
  const running = useRef(false)
  async function confirm() {
    if (running.current) return
    running.current = true
    setPending(true)
    try {
      await onConfirm()
      onOpenChange(false)
    } catch (error) {
      onError(error)
    } finally {
      running.current = false
      setPending(false)
    }
  }
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!running.current) onOpenChange(next)
      }}
    >
      <AlertDialogContent
        finalFocus={() => {
          const target = returnFocusRef?.current
          return target?.isConnected ? target : true
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {children}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>{labels.cancel}</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={pending}
            onClick={() => {
              void confirm()
            }}
          >
            {pending ? labels.pending : labels.confirm}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
