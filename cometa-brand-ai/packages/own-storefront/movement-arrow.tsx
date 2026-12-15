/** Decorative line icon. Link and button text supplies the accessible name. */
export function MovementArrow({ direction = 'right' }: { direction?: 'right' | 'left' | 'up-right' }) {
  const path = direction === 'left' ? 'M21 12H4m6-6-6 6 6 6' : direction === 'up-right' ? 'M5 19 19 5M7 5h12v12' : 'M3 12h17m-6-6 6 6-6 6';
  return <svg className="movement-arrow" aria-hidden="true" focusable="false" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d={path}/></svg>;
}
