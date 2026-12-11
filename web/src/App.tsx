import type { ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import type { Permission } from '@pasal/shared';
import { AuthProvider, useAuth } from './lib/auth';
import { Layout } from './components/Layout';
import { Loading, Toaster } from './components/ui';
import { Login } from './pages/Login';
import { Home } from './pages/Home';
import { Sell } from './pages/Sell';
import { Receipt, CreditNoteView } from './pages/Receipt';
import { Returns } from './pages/Returns';
import { CashDown } from './pages/CashDown';
import { Stock } from './pages/Stock';
import { AddStock } from './pages/AddStock';
import { ProductForm } from './pages/ProductForm';
import { Snap } from './pages/Snap';
import { Customers } from './pages/Customers';
import { Staff } from './pages/Staff';

function Guard({ perm, children }: { perm?: Permission; children: ReactNode }) {
  const { can } = useAuth();
  if (perm && !can(perm)) return <Navigate to="/sell" replace />;
  return <>{children}</>;
}

function Routed() {
  const { me, loading, can } = useAuth();
  if (loading) return <Loading />;
  if (!me) return <Login />;
  return (
    <Layout>
      <Routes>
        <Route path="/" element={can('reports') ? <Home /> : <Navigate to="/sell" replace />} />
        <Route path="/sell" element={<Sell />} />
        <Route path="/receipt/:id" element={<Receipt />} />
        <Route path="/credit/:id" element={<CreditNoteView />} />
        <Route path="/returns" element={<Returns />} />
        <Route
          path="/cash-down"
          element={
            <Guard perm="cashdown">
              <CashDown />
            </Guard>
          }
        />
        <Route
          path="/stock"
          element={
            <Guard perm="reports">
              <Stock />
            </Guard>
          }
        />
        <Route
          path="/stock/:id"
          element={
            <Guard perm="reports">
              <Stock />
            </Guard>
          }
        />
        <Route
          path="/add-stock"
          element={
            <Guard perm="stock.add">
              <AddStock />
            </Guard>
          }
        />
        <Route
          path="/products/new"
          element={
            <Guard perm="products.edit">
              <ProductForm />
            </Guard>
          }
        />
        <Route
          path="/products/:id/edit"
          element={
            <Guard perm="products.edit">
              <ProductForm />
            </Guard>
          }
        />
        <Route
          path="/snap"
          element={
            <Guard perm="products.edit">
              <Snap />
            </Guard>
          }
        />
        <Route
          path="/customers"
          element={
            <Guard perm="customers">
              <Customers />
            </Guard>
          }
        />
        <Route
          path="/customers/:id"
          element={
            <Guard perm="customers">
              <Customers />
            </Guard>
          }
        />
        <Route
          path="/staff"
          element={
            <Guard perm="staff">
              <Staff />
            </Guard>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routed />
        <Toaster />
      </AuthProvider>
    </BrowserRouter>
  );
}
