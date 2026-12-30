import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ProfileForm } from './ProfileForm';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ProfileForm />
  </StrictMode>
);
