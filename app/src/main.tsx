import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Rip } from './Rip.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Rip />
  </StrictMode>,
)
