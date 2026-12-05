import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import UserManagement from '../UserManagement';
import { usersAPI } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';

jest.mock('../../contexts/AuthContext', () => ({
  useAuth: jest.fn(),
}));

jest.mock('../../contexts/ToastContext', () => ({
  useToast: jest.fn(),
}));

jest.mock('../../contexts/ConfirmContext', () => ({
  useConfirm: () => jest.fn().mockResolvedValue(true),
}));

jest.mock('../../services/api', () => ({
  usersAPI: {
    getUsers: jest.fn(),
    createUser: jest.fn(),
    updateUser: jest.fn(),
    resetPassword: jest.fn(),
    deleteUser: jest.fn(),
  },
}));

const users = [
  {
    id: 'user-1',
    email: 'ana@example.com',
    full_name: 'Ana Pérez',
    phone: '999111222',
    role: 'owner',
    is_active: true,
  },
];

const renderPage = () =>
  render(
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <UserManagement />
    </MemoryRouter>
  );

describe('UserManagement', () => {
  let mockToast;

  beforeEach(() => {
    jest.clearAllMocks();
    mockToast = { success: jest.fn(), info: jest.fn(), error: jest.fn() };
    useAuth.mockReturnValue({ isAdmin: true, user: { id: 'admin-1' } });
    useToast.mockReturnValue(mockToast);
    usersAPI.getUsers.mockResolvedValue({ data: users });
    usersAPI.resetPassword.mockResolvedValue({ data: { message: 'ok' } });
  });

  test('resets a user password from the actions menu', async () => {
    renderPage();
    await screen.findByText('Ana Pérez');

    fireEvent.click(screen.getByRole('button', { name: 'Acciones para Ana Pérez' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Restablecer contraseña/i }));

    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Nueva contraseña/), {
      target: { value: 'ResetPass123' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Restablecer' }));

    await waitFor(() =>
      expect(usersAPI.resetPassword).toHaveBeenCalledWith('user-1', {
        new_password: 'ResetPass123',
      })
    );
    expect(mockToast.success).toHaveBeenCalledWith(
      'Contraseña restablecida correctamente'
    );
  });

  test('toggles the active state when editing a user', async () => {
    renderPage();
    await screen.findByText('Ana Pérez');

    fireEvent.click(screen.getByRole('button', { name: 'Acciones para Ana Pérez' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Editar/i }));

    const dialog = await screen.findByRole('dialog');
    const activeSwitch = within(dialog).getByRole('switch');
    fireEvent.click(activeSwitch);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() =>
      expect(usersAPI.updateUser).toHaveBeenCalledWith(
        'user-1',
        expect.objectContaining({ is_active: false })
      )
    );
  });
});
