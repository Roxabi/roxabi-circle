import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App, createAppQueryClient } from './app'
import { identity } from './identity/identity'
import { createAppRouter } from './router'
import './index.css'

document.title = identity.name
const root = document.getElementById('root')
if (!root) throw new Error('root missing')

createRoot(root).render(
  <StrictMode>
    <App router={createAppRouter()} queryClient={createAppQueryClient()} />
  </StrictMode>,
)
