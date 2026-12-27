// 图标沿用 OpenAgent 网页版的路径。
const paths: Record<string, string> = {
  panel: 'M3 4h18v16H3Z M9 4v16', plus: 'M12 4v16M4 12h16', search: 'M18 10a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0M16 16l5 5',
  layers: 'M12 3 2 8l10 5 10-5zM2 12l10 5 10-5M2 16l10 5 10-5',
  gear: 'M9 3h6l.7 2.3 2 .9 2.1-.2 2 4-1.8 2 1.8 2-2 4-2.1-.2-2 .9L15 21H9l-.7-2.3-2-.9-2.1.2-2-4L4 12l-1.8-2 2-4 2.1.2 2-.9ZM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0',
  model: 'M12 2 15 8 22 9 18 15 19 21 12 18 5 21 6 15 2 9 9 8Z M12 2v16M2 9l16 6M22 9 6 15', up: 'M12 20V4m-7 7 7-7 7 7',
  compass: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M16 8l-3 6-6 3 3-6z', write: 'M14 5H4v15h15V10M10 14l1-4 8-8 3 3-8 8Z',
  bulb: 'M9 18h6 M10 21h4M9 15c0-2-4-3-4-7a7 7 0 0 1 14 0c0 4-4 5-4 7Z', x: 'M5 5l14 14M19 5 5 19',
  flow: 'M3 3h6v6H3ZM15 15h6v6h-6ZM6 9v6q0 3 3 3h6', copy: 'M8 8h12v13H8zM4 16V3h12',
  left: 'M15 5l-7 7 7 7', right: 'M9 5l7 7-7 7', reload: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7', clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 7v5l3 3',
  globe: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18', page: 'M6 3h9l4 4v14H6ZM14 3v5h5M9 13h7M9 17h7',
  flower: 'M12 8a3 3 0 1 1 0 6 3 3 0 0 1 0-6M12 2v4M12 16v6M5 7l3 2M16 15l3 2M5 17l3-2M16 9l3-2'
}

export function Icon({ k, className }: { k: string; className?: string }) {
  if (k === 'logo') {
    return (
      <svg viewBox="0 0 60 60" className={className}>
        {Array.from({ length: 10 }, (_, i) => <path key={i} fill="#df5935" transform={`rotate(${i * 36} 30 30)`} d="M26 20Q22 12 27 2Q34 0 35 6L32 21Z" />)}
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d={paths[k]} />
    </svg>
  )
}
