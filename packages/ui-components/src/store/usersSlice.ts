import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import axios from 'axios';
import { client } from '../platform/api-client';
import { ApiEndpoints } from '../platform/endpoints';

/**
 * The shop's users, and what each of them is.
 *
 * The catalogue is the tenant's own, read from /api/v1/roles: the product's
 * three levels (Owner, Admin, Cashier) plus any role the client built. Nothing
 * here invents a role, and a user never exists without one.
 */
export interface ShopUser {
  id: string;
  name: string;
  email: string;
  phone?: string;
  isActive: boolean;
  roleIds: string[];
  roleNames: string[];
}

export interface ShopRole {
  id: string;
  name: string;
  isSystemRole: boolean;
}

export interface UsersState {
  users: ShopUser[];
  roles: ShopRole[];
  status: 'idle' | 'loading' | 'succeeded' | 'failed';
  saving: boolean;
  error: string | null;
}

const initialState: UsersState = {
  users: [],
  roles: [],
  status: 'idle',
  saving: false,
  error: null,
};

function messageOf(error: unknown): string {
  if (axios.isAxiosError(error)) {
    return (
      (error.response?.data as { error?: { message?: string } })?.error?.message ?? error.message
    );
  }
  return (error as Error)?.message ?? 'Unexpected error';
}

export const fetchUsers = createAsyncThunk<
  { users: ShopUser[]; roles: ShopRole[] },
  void,
  { rejectValue: string }
>('users/fetch', async (_, thunkAPI) => {
  try {
    const [usersResponse, rolesResponse] = await Promise.all([
      client.get(ApiEndpoints.Users),
      client.get(ApiEndpoints.Roles),
    ]);
    return {
      users: (usersResponse.data?.data?.users ?? []) as ShopUser[],
      roles: (rolesResponse.data?.data?.roles ?? []) as ShopRole[],
    };
  } catch (error) {
    return thunkAPI.rejectWithValue(messageOf(error));
  }
});

export const createUser = createAsyncThunk<
  void,
  { name: string; email: string; password: string; roleId: string },
  { rejectValue: string }
>('users/create', async (input, thunkAPI) => {
  try {
    await client.post(ApiEndpoints.Users, input);
  } catch (error) {
    return thunkAPI.rejectWithValue(messageOf(error));
  }
});

export const changeUserRole = createAsyncThunk<
  void,
  { userId: string; roleId: string },
  { rejectValue: string }
>('users/changeRole', async ({ userId, roleId }, thunkAPI) => {
  try {
    await client.patch(`${ApiEndpoints.Users}/${userId}`, { roleId });
  } catch (error) {
    return thunkAPI.rejectWithValue(messageOf(error));
  }
});

const usersSlice = createSlice({
  name: 'users',
  initialState,
  reducers: {},
  extraReducers: (builder) => {
    builder
      .addCase(fetchUsers.pending, (state) => {
        state.status = 'loading';
        state.error = null;
      })
      .addCase(fetchUsers.fulfilled, (state, action) => {
        state.status = 'succeeded';
        state.users = action.payload.users;
        state.roles = action.payload.roles;
      })
      .addCase(fetchUsers.rejected, (state, action) => {
        state.status = 'failed';
        state.error = action.payload ?? 'Could not load users';
      })
      .addCase(changeUserRole.pending, (state) => {
        state.saving = true;
        state.error = null;
      })
      .addCase(changeUserRole.fulfilled, (state) => {
        state.saving = false;
      })
      .addCase(changeUserRole.rejected, (state, action) => {
        state.saving = false;
        state.error = action.payload ?? 'Could not change the role';
      })
      .addCase(createUser.pending, (state) => {
        state.saving = true;
        state.error = null;
      })
      .addCase(createUser.fulfilled, (state) => {
        state.saving = false;
      })
      .addCase(createUser.rejected, (state, action) => {
        state.saving = false;
        state.error = action.payload ?? 'Could not add the user';
      });
  },
});

export default usersSlice.reducer;
