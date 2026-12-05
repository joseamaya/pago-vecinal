import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import OwnerManagement from '../OwnerManagement';
import { ownersAPI, usersAPI } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { useConfirm } from '../../contexts/ConfirmContext';

jest.mock('../../contexts/AuthContext', () => ({
  useAuth: jest.fn(),
}));

jest.mock('../../contexts/ToastContext', () => ({
  useToast: jest.fn(),
}));

jest.mock('../../contexts/ConfirmContext', () => ({
  useConfirm: jest.fn(),
}));

jest.mock('../../services/api', () => ({
  ownersAPI: {
    getOwners: jest.fn(),
    createOwner: jest.fn(),
    updateOwner: jest.fn(),
    bulkLinkOwners: jest.fn(),
    deleteOwner: jest.fn(),
  },
  usersAPI: {
    getUsers: jest.fn(),
  },
}));

const owners = [
  {
    id: 'owner-1',
    full_name: 'Ana Pérez',
    phone: '999111222',
    email: 'ana@example.com',
    user_id: null,
    is_active: true,
  },
  {
    id: 'owner-2',
    full_name: 'Luis Díaz',
    phone: null,
    email: 'luis@example.com',
    user_id: 'user-1',
    is_active: false,
  },
];

const users = [
  {
    id: 'user-1',
    full_name: 'Luis Díaz',
    email: 'luis@example.com',
    phone: null,
    role: 'owner',
    is_active: true,
  },
];

let mockToast;

const renderPage = () =>
  render(
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <OwnerManagement />
    </MemoryRouter>
  );

describe('OwnerManagement', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockToast = {
      success: jest.fn(),
      info: jest.fn(),
      error: jest.fn(),
      warning: jest.fn(),
    };
    useAuth.mockReturnValue({ isAdmin: true });
    useToast.mockReturnValue(mockToast);
    useConfirm.mockReturnValue(jest.fn().mockResolvedValue(true));
    ownersAPI.getOwners.mockResolvedValue({ data: owners });
    usersAPI.getUsers.mockResolvedValue({ data: users });
    ownersAPI.bulkLinkOwners.mockResolvedValue({
      data: {
        linked: 1,
        skipped_no_contact: 0,
        skipped_no_match: 0,
        skipped_not_owner: 0,
        skipped_inactive_user: 0,
        skipped_user_linked: 0,
        items: [],
      },
    });
  });

  test('lists owners and their linked account', async () => {
    renderPage();

    expect(await screen.findByText('Ana Pérez')).toBeInTheDocument();
    expect(screen.getAllByText('Luis Díaz').length).toBeGreaterThan(0);
    expect(screen.getAllByText('luis@example.com').length).toBeGreaterThan(0);
  });

  test('bulk links owner accounts and refreshes the list', async () => {
    renderPage();
    await screen.findByText('Ana Pérez');

    fireEvent.click(screen.getByRole('button', { name: /Vincular cuentas/i }));

    await waitFor(() => expect(ownersAPI.bulkLinkOwners).toHaveBeenCalled());
    expect(useConfirm).toHaveBeenCalled();
    expect(mockToast.success).toHaveBeenCalledWith(
      expect.stringContaining('1 vinculado(s)')
    );
    expect(ownersAPI.getOwners).toHaveBeenCalledTimes(2);
  });

  test('shows a permission message for non-admin users', async () => {
    useAuth.mockReturnValue({ isAdmin: false });
    renderPage();

    expect(
      await screen.findByText('No tienes permisos para acceder a esta página.')
    ).toBeInTheDocument();
    await waitFor(() => expect(ownersAPI.getOwners).toHaveBeenCalled());
  });
});
