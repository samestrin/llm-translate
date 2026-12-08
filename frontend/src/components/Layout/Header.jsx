import React, { useState, useEffect, useCallback } from 'react';
import { useLocation } from 'react-router-dom';
import { useTheme } from '../../contexts/ThemeContext';
import NavigationLink from './NavigationLink';
import MobileMenu from './MobileMenu';
import Logo from './Logo';

// The shell's nav is a row of text links: no icons, on a desktop or in the phone menu.
const navigation = [
  { name: 'Home', href: '/' },
  { name: 'History', href: '/history' },
];

const Header = () => {
  const { pathname } = useLocation();
  const { darkMode, toggleTheme } = useTheme();
  const [menuOpen, setMenuOpen] = useState(false);

  const isActive = useCallback((path) => pathname === path, [pathname]);
  const toggleMenu = useCallback(() => setMenuOpen((open) => !open), []);
  const closeMenu = useCallback(() => setMenuOpen(false), []);

  // A route change always closes the phone menu.
  useEffect(() => setMenuOpen(false), [pathname]);

  return (
    <header className="sticky top-0 z-40 border-b border-line bg-surface">
      <div className="app-bar mx-auto max-w-shell flex-nowrap justify-between px-gutter">
        <Logo />

        {/* Beside the name (the shell's nav slot): its right margin pushes the
            actions to the bar's right edge. */}
        <nav aria-label="Main" className="mr-auto hidden md:block">
          <ul className="flex items-center gap-1">
            {navigation.map((item) => (
              <li key={item.href}>
                <NavigationLink item={item} isActive={isActive} />
              </li>
            ))}
          </ul>
        </nav>

        <div className="flex items-center gap-2">
          {/* The label names what a click does, so the way back is always visible. */}
          <button type="button" onClick={toggleTheme} className="button secondary theme-toggle">
            {darkMode ? 'Light theme' : 'Dark theme'}
          </button>
          <MobileMenu
            navigation={navigation}
            isActive={isActive}
            open={menuOpen}
            onToggle={toggleMenu}
            onClose={closeMenu}
          />
        </div>
      </div>
    </header>
  );
};

export default Header;
