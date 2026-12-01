import ProductForm from '@/components/admin/ProductForm'
import { requirePage } from '@/lib/rbac'

export const metadata = { title: 'New Product — Admin' }

export default async function NewProductPage() {
  await requirePage('products.create')
  return (
    <div>
      <h1 className="text-3xl font-black text-navy mb-8">Add Product</h1>
      <ProductForm />
    </div>
  )
}
