import React, { useEffect, useMemo, useState } from 'react';
import { ColumnDef } from '../components/ui/Primitives';
import { Plus, Ruler, CreditCard, Trash2, ArrowLeft, Download, Pencil, Upload, Eye, FileText, ImagePlus } from 'lucide-react';
import { apiRequest, fetchAuthenticatedPdfBytes } from '../lib/api';
import { PdfCanvasViewer } from '../components/PdfCanvasViewer';
import { MeasurementPhotoRecord, MeasurementPhotosSection } from '../components/MeasurementPhotosSection';
import { downloadPaymentReceiptPdf, WindowSummaryLine } from '../lib/pdf';
import {
  applyMeasurementRounding,
  BusinessSettings,
  CONFIRMATION_STATUSES,
  convertToDecimalFeet,
  formatDateDDMMYYYY,
  formatINR,
  MeasurementUnit,
  RoundingRule,
  todayISO,
} from '../../shared/types';
import {
  Button,
  ConfirmDialog,
  DataTable,
  FieldLabel,
  Input,
  Modal,
  Panel,
  Select,
  StatusText,
  Textarea,
} from '../components/ui/Primitives';
import { MinimalLoader } from '../components/ui/MinimalLoader';

interface ClientsProjectsModuleProps {
  settings: BusinessSettings;
  initialFilter?: string;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}

export function ClientsProjectsModule({
  settings,
  initialFilter,
  onNotify,
}: ClientsProjectsModuleProps) {
  const [viewTab, setViewTab] = useState<'projects' | 'enquiries' | 'customers'>(
    initialFilter === 'enquiries' ? 'enquiries' : 'projects'
  );
  const [stageFilter, setStageFilter] = useState<string>(initialFilter && initialFilter !== 'enquiries' ? initialFilter : 'all');

  const [customers, setCustomers] = useState<Array<Record<string, string>>>([]);
  const [enquiries, setEnquiries] = useState<Array<Record<string, string>>>([]);
  const [projects, setProjects] = useState<Array<Record<string, string>>>([]);
  const [loading, setLoading] = useState(true);

  // Detail workspace for a selected project
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [projectDetail, setProjectDetail] = useState<{
    project: Record<string, string>;
    customer: Record<string, string> | null;
    enquiries: Array<Record<string, string>>;
    measurements: Array<Record<string, string>>;
    measurementPhotos?: MeasurementPhotoRecord[];
    documents: Array<Record<string, string>>;
    documentItems?: Array<Record<string, string>>;
    payments: Array<Record<string, string>>;
    materialIssues: Array<Record<string, string>>;
    materialUsage?: Array<Record<string, string>>;
    wastage: Array<Record<string, string>>;
  } | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailTab, setDetailTab] = useState<'overview' | 'measurements' | 'documents' | 'payments' | 'timeline'>('overview');
  const [photoModalTrigger, setPhotoModalTrigger] = useState(0);

  // Modals
  const [showEnqModal, setShowEnqModal] = useState(false);
  const [customerMode, setCustomerMode] = useState<'new' | 'existing'>('new');
  const [recordEnquiryToggle, setRecordEnquiryToggle] = useState(true);
  const [showProjModal, setShowProjModal] = useState(false);
  const [editingProjId, setEditingProjId] = useState<string | null>(null);
  const [showMeasModal, setShowMeasModal] = useState(false);
  const [editingMeasId, setEditingMeasId] = useState<string | null>(null);
  const [showPayModal, setShowPayModal] = useState(false);
  const [editingPayId, setEditingPayId] = useState<string | null>(null);
  const [showBillModal, setShowBillModal] = useState(false);
  const [billForm, setBillForm] = useState({
    final_billed_amount: '',
    timeline_note: '',
  });

  // Upload & View Bill PDF modals
  const [showUploadPdfModal, setShowUploadPdfModal] = useState(false);
  const [uploadPdfFile, setUploadPdfFile] = useState<File | null>(null);
  const [uploadPdfDate, setUploadPdfDate] = useState(todayISO());
  const [uploadPdfNotes, setUploadPdfNotes] = useState('');
  const [viewerPdf, setViewerPdf] = useState<{
    title: string;
    url: string;
    data: Uint8Array;
    fileName: string;
  } | null>(null);
  const [confirmDeleteProj, setConfirmDeleteProj] = useState<{ id: string; ref: string } | null>(null);

  // Edit Customer & Edit Enquiry modals
  const [editingCustId, setEditingCustId] = useState<string | null>(null);
  const [custEditForm, setCustEditForm] = useState({
    name: '',
    mobile: '',
    alternate_mobile: '',
    address: '',
    area: '',
    site_address: '',
    gstin: '',
    notes: '',
  });
  const [editingEnqId, setEditingEnqId] = useState<string | null>(null);
  const [enqEditForm, setEnqEditForm] = useState({
    enquiry_date: todayISO(),
    requirement: '',
    window_material_type: '',
    approx_quantity: '',
    rough_estimate_amount: '',
    confirmation_status: 'Pending Review',
    follow_up_date: '',
    site_address: '',
    area: '',
    description: '',
    notes: '',
  });

  // Unified Customer + Enquiry Form
  const [enqForm, setEnqForm] = useState({
    customer_id: '',
    customer_name: '',
    mobile: '',
    alternate_mobile: '',
    address: '',
    gstin: '',
    enquiry_date: todayISO(),
    requirement: '',
    window_material_type: 'uPVC',
    approx_quantity: '',
    description: '',
    rough_estimate_amount: '',
    confirmation_status: 'Pending Review',
    follow_up_date: '',
    site_address: '',
    area: '',
    notes: '',
    create_project: true,
    project_title: '',
  });

  const [projForm, setProjForm] = useState({
    customer_id: '',
    title: '',
    site_address: '',
    area: '',
    stage: 'New Enquiry',
    rough_estimate: '',
    measurement_date: '',
    notes: '',
  });

  const [measForm, setMeasForm] = useState({
    window_code: 'W1',
    room_location: '',
    material: 'uPVC',
    window_type: 'sliding3',
    width_raw: '',
    height_raw: '',
    unit: 'in' as MeasurementUnit,
    width_round_rule: 'ceil05' as RoundingRule,
    height_round_rule: 'ceil05' as RoundingRule,
    width_custom_ft: '',
    height_custom_ft: '',
    quantity: '1',
    measurement_date: todayISO(),
    notes: '',
  });

  const [payForm, setPayForm] = useState({
    payment_date: todayISO(),
    amount: '',
    payment_method: 'UPI',
    payment_category: 'Advance' as 'Advance' | 'Partial' | 'Final',
    reference_no: '',
    notes: '',
  });

  const [submitting, setSubmitting] = useState(false);

  const activeStages = useMemo(
    () => (settings.projectStages || []).filter((s) => s.active).sort((a, b) => a.order - b.order),
    [settings.projectStages]
  );

  const loadAll = async () => {
    setLoading(true);
    try {
      const [cRes, eRes, pRes] = await Promise.all([
        apiRequest<{ customers: Array<Record<string, string>> }>('/api/customers'),
        apiRequest<{ enquiries: Array<Record<string, string>> }>('/api/enquiries'),
        apiRequest<{ projects: Array<Record<string, string>> }>('/api/projects'),
      ]);
      setCustomers(cRes.customers);
      setEnquiries(eRes.enquiries);
      setProjects(pRes.projects);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  };

  const loadProjectDetail = async (id: string, showSpinner = false) => {
    if (showSpinner) setLoadingDetail(true);
    try {
      const res = await apiRequest<typeof projectDetail>(`/api/projects/${id}`);
      setProjectDetail(res);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      if (showSpinner) setLoadingDetail(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  useEffect(() => {
    if (selectedProjectId) {
      loadProjectDetail(selectedProjectId, true);
    } else {
      setProjectDetail(null);
      setLoadingDetail(false);
    }
  }, [selectedProjectId]);

  const filteredProjects = useMemo(() => {
    if (stageFilter === 'all') return projects;
    if (stageFilter === 'awaiting') {
      return projects.filter((p) => ['New Enquiry', 'Rough Estimate Given', 'Customer Interested'].includes(p.stage));
    }
    if (stageFilter === 'measurement') {
      return projects.filter((p) =>
        ['Customer Confirmed', 'Measurement Pending', 'Measurement Scheduled'].includes(p.stage)
      );
    }
    if (stageFilter === 'quoted') {
      return projects.filter((p) =>
        ['First Quotation Sent', 'Revision Requested', 'Revised Quotation Sent'].includes(p.stage)
      );
    }
    if (stageFilter === 'advance') return projects.filter((p) => p.stage === 'Final Quotation Approved');
    if (stageFilter === 'fabrication') {
      return projects.filter((p) =>
        ['Material Procurement', 'Material Issued', 'Fabrication in Progress'].includes(p.stage)
      );
    }
    if (stageFilter === 'installation') {
      return projects.filter((p) =>
        ['Fabrication Completed', 'Quality Checking', 'Ready for Installation', 'Installation Scheduled'].includes(p.stage)
      );
    }
    if (stageFilter === 'bill_pending') return projects.filter((p) => p.stage === 'Installation Completed');
    if (stageFilter === 'outstanding') return projects.filter((p) => Number(p.outstanding_balance || 0) > 0.01);
    return projects.filter((p) => p.stage === stageFilter);
  }, [projects, stageFilter]);

  // Live preview of measurement conversion
  const measPreview = useMemo(() => {
    const wExact = convertToDecimalFeet(measForm.width_raw, measForm.unit);
    const hExact = convertToDecimalFeet(measForm.height_raw, measForm.unit);
    const wBill =
      measForm.unit === 'ft'
        ? wExact
        : applyMeasurementRounding(wExact, measForm.width_round_rule, measForm.width_custom_ft);
    const hBill =
      measForm.unit === 'ft'
        ? hExact
        : applyMeasurementRounding(hExact, measForm.height_round_rule, measForm.height_custom_ft);
    const qty = Math.max(1, parseInt(measForm.quantity, 10) || 1);
    const sqftUnit = wBill * hBill;
    return { wExact, hExact, wBill, hBill, sqftUnit, totalSqft: sqftUnit * qty };
  }, [measForm]);

  const openUnifiedEnquiryModal = (withEnquiry = true) => {
    setCustomerMode('new');
    setRecordEnquiryToggle(withEnquiry);
    setShowEnqModal(true);
  };

  const resetEnqForm = () => {
    setEnqForm({
      customer_id: '',
      customer_name: '',
      mobile: '',
      alternate_mobile: '',
      address: '',
      gstin: '',
      enquiry_date: todayISO(),
      requirement: '',
      window_material_type: 'uPVC',
      approx_quantity: '',
      description: '',
      rough_estimate_amount: '',
      confirmation_status: 'Pending Review',
      follow_up_date: '',
      site_address: '',
      area: '',
      notes: '',
      create_project: true,
      project_title: '',
    });
  };

  const handleCreateEnquiry = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      if (!recordEnquiryToggle) {
        await apiRequest('/api/customers', {
          method: 'POST',
          body: {
            name: enqForm.customer_name,
            mobile: enqForm.mobile,
            alternate_mobile: enqForm.alternate_mobile,
            address: enqForm.address,
            area: enqForm.area,
            site_address: enqForm.site_address,
            gstin: enqForm.gstin,
            notes: enqForm.notes || enqForm.description,
          },
        });
        onNotify('Customer added successfully.');
      } else {
        const payload =
          customerMode === 'existing'
            ? { ...enqForm, customer_name: '' }
            : { ...enqForm, customer_id: '' };
        await apiRequest('/api/enquiries', { method: 'POST', body: payload });
        onNotify(customerMode === 'new' ? 'Customer & enquiry recorded.' : 'Enquiry recorded.');
      }
      setShowEnqModal(false);
      resetEnqForm();
      await loadAll();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      if (editingProjId) {
        const editedId = editingProjId;
        await apiRequest(`/api/projects/${editedId}`, { method: 'PUT', body: projForm });
        setShowProjModal(false);
        setEditingProjId(null);
        setProjForm({
          customer_id: '', title: '', site_address: '', area: '', stage: 'New Enquiry',
          rough_estimate: '', measurement_date: '', notes: '',
        });
        await Promise.all([
          loadAll(),
          selectedProjectId === editedId ? loadProjectDetail(editedId) : Promise.resolve(),
        ]);
        onNotify('Project updated.');
      } else {
        await apiRequest('/api/projects', { method: 'POST', body: projForm });
        setShowProjModal(false);
        setEditingProjId(null);
        setProjForm({
          customer_id: '', title: '', site_address: '', area: '', stage: 'New Enquiry',
          rough_estimate: '', measurement_date: '', notes: '',
        });
        await loadAll();
        onNotify('Project created.');
      }
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const openEditProject = (proj: Record<string, string>) => {
    setEditingProjId(proj.id);
    setProjForm({
      customer_id: proj.customer_id || '',
      title: proj.title || '',
      site_address: proj.site_address || '',
      area: proj.area || '',
      stage: proj.stage || 'New Enquiry',
      rough_estimate: proj.rough_estimate || '',
      measurement_date: proj.measurement_date || '',
      notes: proj.notes || '',
    });
    setShowProjModal(true);
  };

  const handleDeleteProject = async (projId: string, refLabel: string) => {
    try {
      await apiRequest(`/api/projects/${projId}`, { method: 'DELETE' });
      onNotify(`Removed project ${refLabel}.`);
      if (selectedProjectId === projId) {
        setSelectedProjectId('');
        setProjectDetail(null);
      }
      await loadAll();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const openEditCustomer = (c: Record<string, string>) => {
    setEditingCustId(c.id);
    setCustEditForm({
      name: c.name || '',
      mobile: c.mobile || '',
      alternate_mobile: c.alternate_mobile || '',
      address: c.address || '',
      area: c.area || '',
      site_address: c.site_address || '',
      gstin: c.gstin || '',
      notes: c.notes || '',
    });
  };

  const handleSaveCustomerEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCustId) return;
    setSubmitting(true);
    try {
      await apiRequest(`/api/customers/${editingCustId}`, { method: 'PUT', body: custEditForm });
      setEditingCustId(null);
      await Promise.all([
        loadAll(),
        selectedProjectId ? loadProjectDetail(selectedProjectId) : Promise.resolve(),
      ]);
      onNotify('Customer details updated.');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteCustomer = async (id: string, name: string) => {
    try {
      await apiRequest(`/api/customers/${id}`, { method: 'DELETE' });
      onNotify(`Removed customer ${name}.`);
      await loadAll();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const openEditEnquiry = (enq: Record<string, string>) => {
    setEditingEnqId(enq.id);
    setEnqEditForm({
      enquiry_date: enq.enquiry_date || todayISO(),
      requirement: enq.requirement || '',
      window_material_type: enq.window_material_type || '',
      approx_quantity: enq.approx_quantity || '',
      rough_estimate_amount: enq.rough_estimate_amount || '',
      confirmation_status: enq.confirmation_status || 'Pending Review',
      follow_up_date: enq.follow_up_date || '',
      site_address: enq.site_address || '',
      area: enq.area || '',
      description: enq.description || '',
      notes: enq.notes || '',
    });
  };

  const handleSaveEnquiryEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEnqId) return;
    setSubmitting(true);
    try {
      await apiRequest(`/api/enquiries/${editingEnqId}`, { method: 'PUT', body: enqEditForm });
      setEditingEnqId(null);
      onNotify('Enquiry updated.');
      await loadAll();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteEnquiry = async (id: string, enqNo: string) => {
    try {
      await apiRequest(`/api/enquiries/${id}`, { method: 'DELETE' });
      onNotify(`Removed enquiry ${enqNo}.`);
      await loadAll();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleUpdateEnquiryStatus = async (enquiryId: string, confirmation_status: string) => {
    setEnquiries((prev) =>
      prev.map((e) => (e.id === enquiryId ? { ...e, confirmation_status } : e))
    );
    try {
      await apiRequest(`/api/enquiries/${enquiryId}`, {
        method: 'PUT',
        body: { confirmation_status },
      });
      await loadAll();
      onNotify(`Enquiry marked "${confirmation_status}".`);
    } catch (err) {
      await loadAll();
      onNotify((err as Error).message, 'error');
    }
  };

  const handleUpdateProjectStage = async (projectId: string, stage: string) => {
    setProjects((prev) => prev.map((p) => (p.id === projectId ? { ...p, stage } : p)));
    setProjectDetail((prev) =>
      prev && prev.project.id === projectId
        ? { ...prev, project: { ...prev.project, stage } }
        : prev
    );
    try {
      await apiRequest(`/api/projects/${projectId}`, {
        method: 'PUT',
        body: { stage },
      });
      await Promise.all([
        loadAll(),
        selectedProjectId === projectId ? loadProjectDetail(projectId) : Promise.resolve(),
      ]);
      onNotify(`Project stage updated to ${stage}.`);
    } catch (err) {
      await Promise.all([
        loadAll(),
        selectedProjectId === projectId ? loadProjectDetail(projectId) : Promise.resolve(),
      ]);
      onNotify((err as Error).message, 'error');
    }
  };

  const openEditMeasurement = (m: Record<string, string>) => {
    setEditingMeasId(m.id);
    setMeasForm({
      window_code: m.window_code || 'W1',
      room_location: m.room_location || '',
      material: m.material || 'uPVC',
      window_type: m.window_type || 'sliding3',
      width_raw: m.width_raw || '',
      height_raw: m.height_raw || '',
      unit: (m.unit as MeasurementUnit) || 'in',
      width_round_rule: (m.width_round_rule as RoundingRule) || 'ceil05',
      height_round_rule: (m.height_round_rule as RoundingRule) || 'ceil05',
      width_custom_ft: m.width_custom_ft || '',
      height_custom_ft: m.height_custom_ft || '',
      quantity: m.quantity || '1',
      measurement_date: m.measurement_date || todayISO(),
      notes: m.notes || '',
    });
    setShowMeasModal(true);
  };

  const handleAddMeasurement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectDetail) return;
    setSubmitting(true);
    try {
      if (editingMeasId) {
        await apiRequest(`/api/measurements/${editingMeasId}`, {
          method: 'PUT',
          body: {
            ...measForm,
            quantity: Number(measForm.quantity) || 1,
          },
        });
        onNotify('Measurement updated.');
      } else {
        await apiRequest('/api/measurements', {
          method: 'POST',
          body: {
            ...measForm,
            customer_id: projectDetail.project.customer_id,
            project_id: projectDetail.project.id,
            quantity: Number(measForm.quantity) || 1,
          },
        });
        onNotify('Measurement added to project.');
      }
      setShowMeasModal(false);
      setEditingMeasId(null);
      const nextIdx = projectDetail.measurements.length + 2;
      setMeasForm({
        window_code: `W${nextIdx}`,
        room_location: '',
        material: 'uPVC',
        window_type: 'sliding3',
        width_raw: '',
        height_raw: '',
        unit: 'in',
        width_round_rule: 'ceil05',
        height_round_rule: 'ceil05',
        width_custom_ft: '',
        height_custom_ft: '',
        quantity: '1',
        measurement_date: todayISO(),
        notes: '',
      });
      await Promise.all([loadProjectDetail(projectDetail.project.id), loadAll()]);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const openEditPayment = (pay: Record<string, string>) => {
    setEditingPayId(pay.id);
    setPayForm({
      payment_date: pay.payment_date || todayISO(),
      amount: pay.amount || '',
      payment_method: pay.payment_method || 'UPI',
      payment_category: (pay.payment_category as 'Advance' | 'Partial' | 'Final') || 'Partial',
      reference_no: pay.reference_no || '',
      notes: pay.notes || '',
    });
    setShowPayModal(true);
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectDetail) return;
    setSubmitting(true);
    try {
      if (editingPayId) {
        await apiRequest(`/api/customer-payments/${editingPayId}`, {
          method: 'PUT',
          body: {
            ...payForm,
            amount: Number(payForm.amount),
          },
        });
        onNotify('Payment updated.');
      } else {
        await apiRequest('/api/customer-payments', {
          method: 'POST',
          body: {
            ...payForm,
            customer_id: projectDetail.project.customer_id,
            project_id: projectDetail.project.id,
            source_type: 'WINDOW_PROJECT',
            amount: Number(payForm.amount),
            idempotency_key: `wp_${projectDetail.project.id}_${Date.now()}`,
          },
        });
        onNotify('Customer payment recorded.');
      }
      setShowPayModal(false);
      setEditingPayId(null);
      setPayForm({
        payment_date: todayISO(),
        amount: '',
        payment_method: 'UPI',
        payment_category: 'Partial',
        reference_no: '',
        notes: '',
      });
      await Promise.all([loadProjectDetail(projectDetail.project.id), loadAll()]);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeletePayment = async (payId: string, receiptNo: string) => {
    if (!projectDetail) return;
    try {
      await apiRequest(`/api/customer-payments/${payId}`, { method: 'DELETE' });
      await Promise.all([loadProjectDetail(projectDetail.project.id), loadAll()]);
      onNotify(`Removed payment ${receiptNo}.`);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleUploadProjectPdf = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectDetail || !uploadPdfFile) return;
    if (uploadPdfFile.size > 10 * 1024 * 1024) {
      onNotify('PDF file must be under 10 MB.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Failed to read selected PDF file.'));
        reader.readAsDataURL(uploadPdfFile);
      });
      await apiRequest(`/api/projects/${projectDetail.project.id}/pdfs`, {
        method: 'POST',
        body: {
          fileName: uploadPdfFile.name,
          fileDataBase64: dataUrl,
          docDate: uploadPdfDate,
          notes: uploadPdfNotes,
        },
      });
      setShowUploadPdfModal(false);
      setUploadPdfFile(null);
      setUploadPdfNotes('');
      onNotify('Bill PDF uploaded successfully.');
      await loadProjectDetail(projectDetail.project.id);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleViewProjectPdf = async (docRow: Record<string, string>) => {
    if (!projectDetail) return;
    let fileName = `${docRow.doc_no || 'bill'}.pdf`;
    try {
      const meta = docRow.snapshot_json ? JSON.parse(docRow.snapshot_json) : {};
      if (meta.fileName) fileName = String(meta.fileName);
    } catch {
      // use fallback
    }
    try {
      const { data, blobUrl } = await fetchAuthenticatedPdfBytes(
        `/api/projects/${projectDetail.project.id}/pdfs/${docRow.id}/file`
      );
      setViewerPdf({ title: `${docRow.doc_no} · ${fileName}`, url: blobUrl, data, fileName });
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const closeViewerPdf = () => {
    if (viewerPdf?.url) {
      URL.revokeObjectURL(viewerPdf.url);
    }
    setViewerPdf(null);
  };

  const handleDeleteProjectPdf = async (docId: string, label: string) => {
    if (!projectDetail) return;
    try {
      await apiRequest(`/api/projects/${projectDetail.project.id}/pdfs/${docId}`, { method: 'DELETE' });
      onNotify(`Removed PDF ${label}.`);
      await loadProjectDetail(projectDetail.project.id);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const openBillModal = () => {
    if (!projectDetail) return;
    const p = projectDetail.project;
    setBillForm({
      final_billed_amount: Number(p.final_billed_amount || 0) > 0 ? String(Number(p.final_billed_amount)) : '',
      timeline_note: '',
    });
    setShowBillModal(true);
  };

  const handleUpdateBillAmount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectDetail) return;
    setSubmitting(true);
    try {
      await apiRequest(`/api/projects/${projectDetail.project.id}`, {
        method: 'PUT',
        body: {
          final_billed_amount: Number(billForm.final_billed_amount || 0),
          timeline_note: billForm.timeline_note,
        },
      });
      setShowBillModal(false);
      await Promise.all([loadProjectDetail(projectDetail.project.id), loadAll()]);
      onNotify('Total bill amount updated.');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const extractDocSummaryLines = (
    doc: Record<string, string> | undefined,
    docItems: Array<Record<string, string>>,
    measurements: Array<Record<string, string>>
  ): { sourceLabel: string; lines: WindowSummaryLine[] } => {
    if (doc) {
      const sheetItems = docItems.filter((it) => it.document_id === doc.id);
      if (sheetItems.length > 0) {
        return {
          sourceLabel: `${doc.doc_no} (${doc.doc_type}) · ${formatDateDDMMYYYY(doc.doc_date)}`,
          lines: sheetItems.map((it, idx) => {
            const wFt = Number(it.width_ft || 0);
            const hFt = Number(it.height_ft || 0);
            const rawW = it.width_raw || '';
            const rawH = it.height_raw || '';
            const unit = it.dim_unit || 'in';
            const sizeLabel =
              rawW && rawH && unit !== 'ft'
                ? `${rawW}x${rawH} ${unit} (${wFt.toFixed(2)}x${hFt.toFixed(2)} ft)`
                : `${wFt.toFixed(2)} x ${hFt.toFixed(2)} ft`;
            const spec = [
              it.material,
              it.location ? `Loc: ${it.location}` : '',
              it.profile,
              it.color,
              it.glass && it.glass !== 'None' ? it.glass : '',
              it.mesh && it.mesh !== 'None' ? it.mesh : '',
            ]
              .filter(Boolean)
              .join(' · ');
            return {
              code: it.code || `W${idx + 1}`,
              description: it.name || it.window_type || 'Window Item',
              spec,
              sizeLabel,
              qty: Math.max(1, Number(it.qty) || 1),
              sqft: Number(it.total_sqft || 0),
              rate: Number(it.rate || 0),
              pricingMode: it.pricing_mode === 'fixed' ? 'fixed' : 'sqft',
              amount: Number(it.line_amount || 0),
            };
          }),
        };
      }

      try {
        const snap = doc.snapshot_json ? JSON.parse(doc.snapshot_json) : null;
        if (Array.isArray(snap?.items) && snap.items.length > 0) {
          return {
            sourceLabel: `${doc.doc_no} (${doc.doc_type}) · ${formatDateDDMMYYYY(doc.doc_date)}`,
            lines: snap.items.map((it: Record<string, unknown>, idx: number) => {
              const wFt = Number(it.billedW || it.width_ft || 0);
              const hFt = Number(it.billedH || it.height_ft || 0);
              const unit = String(it.dimUnit || 'in');
              const rawW = String(it.width || '');
              const rawH = String(it.height || '');
              const sizeLabel =
                rawW && rawH && unit !== 'ft'
                  ? `${rawW}x${rawH} ${unit} (${wFt.toFixed(2)}x${hFt.toFixed(2)} ft)`
                  : `${wFt.toFixed(2)} x ${hFt.toFixed(2)} ft`;
              const spec = [
                it.material,
                it.location ? `Loc: ${String(it.location)}` : '',
                it.profile,
                it.color,
                it.glass && it.glass !== 'None' ? it.glass : '',
                it.mesh && it.mesh !== 'None' ? it.mesh : '',
              ]
                .filter(Boolean)
                .join(' · ');
              return {
                code: String(it.code || `W${idx + 1}`),
                description: String(it.name || it.type || 'Window Item'),
                spec,
                sizeLabel,
                qty: Math.max(1, Number(it.qty) || 1),
                sqft: Number(it.totalSqft || 0),
                rate: Number(it.rate || 0),
                pricingMode: it.pricingMode === 'fixed' ? 'fixed' : 'sqft',
                amount: Number(it.lineAmount || 0),
              };
            }),
          };
        }
      } catch {
        // fallback below
      }
    }

    if (measurements.length > 0) {
      return {
        sourceLabel: 'Site Measurements (Not yet priced in Window Billing)',
        lines: measurements.map((m, idx) => ({
          code: m.window_code || `W${idx + 1}`,
          description: `${m.material || 'uPVC'} · ${m.window_type || 'Window'}`,
          spec: m.room_location ? `Room: ${m.room_location}` : m.notes || '',
          sizeLabel: `${m.width_raw}x${m.height_raw} ${m.unit} (${m.width_billable_ft}x${m.height_billable_ft} ft)`,
          qty: Math.max(1, Number(m.quantity) || 1),
          sqft: Number(m.total_sqft || 0),
          rate: 0,
          pricingMode: 'sqft',
          amount: 0,
        })),
      };
    }

    return { sourceLabel: 'Project Total Bill Summary', lines: [] };
  };

  // ---------- PROJECT DETAIL VIEW ----------
  if (selectedProjectId && (loadingDetail || !projectDetail || projectDetail.project.id !== selectedProjectId)) {
    return <MinimalLoader label="Loading project details..." />;
  }

  if (selectedProjectId && projectDetail) {
    const p = projectDetail.project;
    const billed = Number(p.final_billed_amount || 0);
    const collected = Number(p.collected_amount || 0);
    const balanceDue = Math.max(0, billed - collected);

    const primaryDoc =
      projectDetail.documents.find((d) => d.doc_type === 'B') ||
      projectDetail.documents.find((d) => d.doc_type === 'FE') ||
      projectDetail.documents[0];

    const summaryExtract = extractDocSummaryLines(
      primaryDoc,
      projectDetail.documentItems || [],
      projectDetail.measurements
    );

    const activePayments = projectDetail.payments.filter((pay) => pay.status !== 'REVERSED');
    const summaryTotalQty = summaryExtract.lines.reduce((s, it) => s + it.qty, 0);
    const summaryTotalSqft = summaryExtract.lines.reduce((s, it) => s + it.sqft, 0);
    const summaryBasic = summaryExtract.lines.reduce((s, it) => s + it.amount, 0);

    const uploadedPdfs = projectDetail.documents.filter((d) => d.doc_type === 'UPLOADED_PDF');
    const measurementPhotos = projectDetail.measurementPhotos || [];
    const parsePdfMeta = (docRow: Record<string, string>) => {
      try {
        return docRow.snapshot_json ? (JSON.parse(docRow.snapshot_json) as { fileName?: string; fileSize?: number; notes?: string }) : {};
      } catch {
        return {};
      }
    };

    let timeline: Array<{ at: string; event: string; actor: string; note?: string }> = [];
    try {
      timeline = p.timeline_json ? JSON.parse(p.timeline_json) : [];
    } catch {
      timeline = [];
    }

    return (
      <div className="space-y-4 sm:space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl p-4 sm:px-5">
          <div className="flex items-start sm:items-center gap-3">
            <Button variant="secondary" size="sm" onClick={() => setSelectedProjectId('')}>
              <ArrowLeft className="w-4 h-4" />
              Back
            </Button>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 truncate">
                {p.project_ref} · {p.title}
              </h2>
              <p className="text-xs text-slate-500">
                {projectDetail.customer?.name} · {projectDetail.customer?.mobile} · {p.site_address || p.area || 'Bengaluru'}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={p.stage}
              onChange={(e) => handleUpdateProjectStage(p.id, e.target.value)}
              className="w-full sm:w-52 min-h-[38px] text-xs font-medium"
            >
              {activeStages.map((st) => (
                <option key={st.id} value={st.name}>
                  {st.order}. {st.name}
                </option>
              ))}
            </Select>
            <Button variant="secondary" size="sm" onClick={openBillModal}>
              <Pencil className="w-3.5 h-3.5" />
              Update Bill Amount
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setEditingPayId(null);
                setShowPayModal(true);
              }}
            >
              <CreditCard className="w-3.5 h-3.5" />
              Record Payment
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setUploadPdfDate(todayISO());
                setUploadPdfFile(null);
                setUploadPdfNotes('');
                setShowUploadPdfModal(true);
              }}
            >
              <Upload className="w-3.5 h-3.5" />
              Upload PDF
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setConfirmDeleteProj({ id: p.id, ref: p.project_ref })}
              className="text-red-600 hover:bg-red-50 hover:text-red-700"
              title="Delete project and its linked cash flows"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete Project
            </Button>
          </div>
        </div>

        {/* Project Financial Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-white border border-slate-200 rounded-xl p-3.5 sm:p-4">
            <p className="text-xs text-slate-500">Manual Rough Est.</p>
            <p className="text-sm font-bold text-slate-900 font-num mt-1">
              {p.rough_estimate ? formatINR(p.rough_estimate) : 'Not entered'}
            </p>
          </div>
          <div className="bg-white border border-slate-900/20 rounded-xl p-3.5 sm:p-4 flex items-start justify-between gap-2">
            <div>
              <p className="text-xs text-slate-600 font-medium">Total Bill Amount</p>
              <p className="text-base font-bold text-slate-950 font-num mt-1">{formatINR(billed)}</p>
            </div>
            <button
              type="button"
              onClick={openBillModal}
              className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer shrink-0"
            >
              Edit
            </button>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-3.5 sm:p-4">
            <p className="text-xs text-slate-500">Total Paid</p>
            <p className="text-base font-bold text-emerald-700 font-num mt-1">{formatINR(collected)}</p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-3.5 sm:p-4">
            <p className="text-xs text-slate-500">Balance Due</p>
            <p className={`text-base font-bold font-num mt-1 ${balanceDue > 0 ? 'text-amber-700' : 'text-slate-900'}`}>
              {formatINR(balanceDue)}
            </p>
          </div>
        </div>

        {/* Sub-navigation Tabs */}
        <div className="overflow-x-auto no-scrollbar -mx-3.5 px-3.5 sm:mx-0 sm:px-0">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg min-w-max">
            {([
              ['overview', 'Summary & Overview'],
              ['measurements', `Measurements (${projectDetail.measurements.length + measurementPhotos.length})`],
              ['documents', `Uploaded Bill PDFs (${uploadedPdfs.length})`],
              ['payments', `Payments (${projectDetail.payments.length})`],
              ['timeline', 'Activity Timeline'],
            ] as const).map(([key, lbl]) => (
              <button
                key={key}
                type="button"
                onClick={() => setDetailTab(key)}
                className={`px-3.5 py-2 sm:py-1.5 text-xs font-medium rounded-md cursor-pointer transition-all duration-150 ease-out active:scale-[0.97] whitespace-nowrap ${
                  detailTab === key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        <div key={detailTab} className="animate-tab-enter">
        {detailTab === 'overview' && (
          <div className="space-y-5">
            {/* Bill & Payment Summary + Uploaded Bill PDFs */}
            <Panel
              title="Bill & Payment Summary"
              subtitle={summaryExtract.sourceLabel}
              action={
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" size="sm" onClick={openBillModal}>
                    <Pencil className="w-3.5 h-3.5" />
                    Update Bill Amount
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setEditingPayId(null);
                      setShowPayModal(true);
                    }}
                  >
                    <CreditCard className="w-3.5 h-3.5" />
                    Record Payment
                  </Button>
                </div>
              }
            >
              {/* Uploaded PDF Bills quick section */}
              {uploadedPdfs.length > 0 && (
                <div className="mb-4 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                  <p className="text-xs font-semibold text-slate-800 uppercase tracking-wide mb-2">
                    Uploaded Bill PDFs ({uploadedPdfs.length})
                  </p>
                  <div className="divide-y divide-slate-200/80">
                    {uploadedPdfs.map((docRow) => {
                      const meta = parsePdfMeta(docRow);
                      return (
                        <div key={docRow.id} className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-2 min-w-0">
                            <FileText className="w-4 h-4 text-red-600 shrink-0" />
                            <div className="min-w-0">
                              <p className="font-semibold text-slate-900 truncate">
                                {meta.fileName || `${docRow.doc_no}.pdf`}
                              </p>
                              <p className="text-[11px] text-slate-500 font-num">
                                {docRow.doc_no} · {formatDateDDMMYYYY(docRow.doc_date)}
                                {meta.notes ? ` · ${meta.notes}` : ''}
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <Button variant="secondary" size="sm" onClick={() => handleViewProjectPdf(docRow)}>
                              <Eye className="w-3.5 h-3.5" />
                              View PDF
                            </Button>
                            <button
                              type="button"
                              onClick={() => handleDeleteProjectPdf(docRow.id, meta.fileName || docRow.doc_no)}
                              className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                              title="Delete PDF"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {summaryExtract.lines.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-300 p-5 text-center space-y-2">
                  <p className="text-xs text-slate-600">
                    Enter the Total Bill Amount, record customer payments, and upload your bill PDF to view it anytime.
                  </p>
                  <div className="flex flex-wrap justify-center gap-2 pt-1">
                    <Button variant="secondary" size="sm" onClick={openBillModal}>
                      Update Bill Amount
                    </Button>
                    <Button
                      size="sm"
                      onClick={() => {
                        setEditingPayId(null);
                        setShowPayModal(true);
                      }}
                    >
                      Record Payment
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-slate-900 text-white">
                      <tr>
                        <th className="px-3 py-2.5 font-semibold">#</th>
                        <th className="px-3 py-2.5 font-semibold">Code</th>
                        <th className="px-3 py-2.5 font-semibold">Description &amp; Spec</th>
                        <th className="px-3 py-2.5 font-semibold whitespace-nowrap">Size (W × H)</th>
                        <th className="px-3 py-2.5 font-semibold text-right">Qty</th>
                        <th className="px-3 py-2.5 font-semibold text-right">Sq.Ft.</th>
                        <th className="px-3 py-2.5 font-semibold text-right">Rate (₹)</th>
                        <th className="px-3 py-2.5 font-semibold text-right">Amount (₹)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {summaryExtract.lines.map((line, i) => (
                        <tr key={`${line.code}_${i}`}>
                          <td className="px-3 py-2.5 font-num text-slate-500">{i + 1}</td>
                          <td className="px-3 py-2.5 font-semibold font-num">{line.code}</td>
                          <td className="px-3 py-2.5">
                            <p className="font-semibold text-slate-900">{line.description}</p>
                            {line.spec && <p className="text-[11px] text-slate-500">{line.spec}</p>}
                          </td>
                          <td className="px-3 py-2.5 font-num whitespace-nowrap">{line.sizeLabel}</td>
                          <td className="px-3 py-2.5 font-num text-right">{line.qty}</td>
                          <td className="px-3 py-2.5 font-num text-right">{line.sqft.toFixed(2)}</td>
                          <td className="px-3 py-2.5 font-num text-right">
                            {line.rate > 0
                              ? `${line.rate.toFixed(2)}${line.pricingMode === 'fixed' ? '/pc' : ''}`
                              : '—'}
                          </td>
                          <td className="px-3 py-2.5 font-num text-right font-semibold text-slate-900">
                            {line.amount > 0 ? formatINR(line.amount) : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="bg-slate-50 border-t border-slate-200 font-bold font-num">
                      <tr>
                        <td className="px-3 py-2.5" colSpan={4}>
                          Total Items / Area
                        </td>
                        <td className="px-3 py-2.5 text-right">{summaryTotalQty}</td>
                        <td className="px-3 py-2.5 text-right">{summaryTotalSqft.toFixed(2)}</td>
                        <td className="px-3 py-2.5" />
                        <td className="px-3 py-2.5 text-right text-slate-950">
                          {summaryBasic > 0 ? formatINR(summaryBasic) : '—'}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}

              {/* Financial & Payment Summary Strip */}
              <div className="mt-4 grid grid-cols-1 lg:grid-cols-2 gap-4 pt-4 border-t border-slate-200">
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <h4 className="text-xs font-semibold text-slate-900 uppercase tracking-wide">
                      Payments Recorded ({activePayments.length})
                    </h4>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingPayId(null);
                        setShowPayModal(true);
                      }}
                      className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
                    >
                      + Record Payment
                    </button>
                  </div>
                  {activePayments.length === 0 ? (
                    <p className="text-xs text-slate-500">No payments recorded yet.</p>
                  ) : (
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg bg-slate-50/50 text-xs">
                      {activePayments.map((pay) => (
                        <div key={pay.id} className="px-3 py-2 flex items-center justify-between gap-2">
                          <div>
                            <span className="font-semibold font-num text-slate-900">{pay.receipt_no}</span>
                            <span className="text-slate-500">
                              {' '}
                              · {pay.payment_category} · {pay.payment_method} · {formatDateDDMMYYYY(pay.payment_date)}
                            </span>
                          </div>
                          <span className="font-bold font-num text-emerald-700">{formatINR(pay.amount)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="rounded-lg bg-slate-50 border border-slate-200 p-3.5 space-y-1.5 text-xs font-num">
                  {primaryDoc && Number(primaryDoc.basic_value || 0) > 0 && (
                    <div className="flex justify-between">
                      <span className="text-slate-600">Quotation Basic Value</span>
                      <span>{formatINR(primaryDoc.basic_value)}</span>
                    </div>
                  )}
                  {primaryDoc && (Number(primaryDoc.cgst || 0) > 0 || Number(primaryDoc.igst || 0) > 0) && (
                    <div className="flex justify-between">
                      <span className="text-slate-600">GST</span>
                      <span>
                        {formatINR(
                          Number(primaryDoc.cgst || 0) +
                            Number(primaryDoc.sgst || 0) +
                            Number(primaryDoc.igst || 0)
                        )}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between text-sm font-bold text-slate-950 pt-1 border-t border-slate-200">
                    <span>Total Bill Amount</span>
                    <span>{formatINR(billed)}</span>
                  </div>
                  <div className="flex justify-between text-emerald-700 font-semibold">
                    <span>Total Paid</span>
                    <span>{formatINR(collected)}</span>
                  </div>
                  <div className="flex justify-between text-sm font-bold text-amber-800 pt-1 border-t border-slate-200">
                    <span>Balance Due</span>
                    <span>{formatINR(balanceDue)}</span>
                  </div>
                </div>
              </div>
            </Panel>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <Panel
                title="Project & Site Details"
                action={
                  <Button variant="secondary" size="sm" onClick={() => openEditProject(p)}>
                    <Pencil className="w-3.5 h-3.5" />
                    Edit Details
                  </Button>
                }
              >
                <div className="space-y-2.5 text-sm">
                  <div className="flex justify-between py-1.5 border-b border-slate-100">
                    <span className="text-slate-500">Customer</span>
                    <span className="font-medium text-slate-900">{projectDetail.customer?.name}</span>
                  </div>
                  <div className="flex justify-between py-1.5 border-b border-slate-100">
                    <span className="text-slate-500">Site Address</span>
                    <span className="text-slate-800 text-right max-w-xs">{p.site_address || '—'}</span>
                  </div>
                  <div className="flex justify-between py-1.5 border-b border-slate-100">
                    <span className="text-slate-500">Area / Locality</span>
                    <span className="text-slate-800">{p.area || '—'}</span>
                  </div>
                  <div className="flex justify-between py-1.5 border-b border-slate-100">
                    <span className="text-slate-500">Measurement Date</span>
                    <span className="font-num">{formatDateDDMMYYYY(p.measurement_date)}</span>
                  </div>
                  <div className="flex justify-between py-1.5">
                    <span className="text-slate-500">Notes</span>
                    <span className="text-slate-800 text-right max-w-xs">{p.notes || '—'}</span>
                  </div>
                </div>
              </Panel>

              <Panel
                title="Materials Used & Wastage"
                subtitle="Logged from Material Usage & Wastage when project completes"
              >
                {(projectDetail.materialUsage || []).length === 0 && projectDetail.materialIssues.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    No materials logged yet. Mark this project as Completed to log used and wasted materials in the Material Usage &amp; Wastage section.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 text-xs">
                    {(projectDetail.materialUsage || []).map((u) => (
                      <div key={u.id} className="py-2 flex justify-between items-center gap-2">
                        <div>
                          <p className="font-semibold text-slate-900">{u.item_name}</p>
                          <p className="text-slate-500 font-num">
                            {formatDateDDMMYYYY(u.usage_date)}{u.notes ? ` · ${u.notes}` : ''}
                          </p>
                        </div>
                        <div className="text-right font-num shrink-0">
                          <p className="font-semibold text-slate-900">
                            Used: {u.consumed_qty} {u.unit}
                          </p>
                          {Number(u.wasted_qty || 0) > 0 && (
                            <p className="text-red-700">
                              Wasted: {u.wasted_qty} {u.unit}
                            </p>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Panel>
            </div>
          </div>
        )}

        {detailTab === 'measurements' && (
          <Panel
            title="Project Site Measurements"
            subtitle="Upload handwritten measurement photos to view anytime, or enter structured window dimensions below."
            action={
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  variant="success"
                  size="sm"
                  onClick={() => setPhotoModalTrigger((n) => n + 1)}
                >
                  <ImagePlus className="w-3.5 h-3.5" />
                  Add Photos
                </Button>
                <Button
                  size="sm"
                  onClick={() => {
                    setEditingMeasId(null);
                    setShowMeasModal(true);
                  }}
                >
                  <Ruler className="w-3.5 h-3.5" />
                  Add Measurement
                </Button>
              </div>
            }
          >
            <div className="space-y-5">
              <MeasurementPhotosSection
                projectId={p.id}
                photos={measurementPhotos}
                onChanged={() => loadProjectDetail(p.id)}
                onNotify={onNotify}
                externalTriggerCount={photoModalTrigger}
              />

              <div>
                <h4 className="text-xs font-semibold text-slate-700 uppercase tracking-wide mb-2.5">
                  Entered Measurements ({projectDetail.measurements.length})
                </h4>
                {projectDetail.measurements.length === 0 ? (
                  <p className="text-xs text-slate-500 py-5 text-center border border-dashed border-slate-200 rounded-lg bg-slate-50/40">
                    No typed measurements yet — upload photos of your handwritten measurements above or click Add Measurement to type them in.
                  </p>
                ) : (
                  <div className="overflow-x-auto border border-slate-200 rounded-lg">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead className="bg-slate-50 border-b border-slate-200">
                        <tr>
                          <th className="px-3 py-2.5 font-semibold text-slate-600">Code</th>
                          <th className="px-3 py-2.5 font-semibold text-slate-600">Room / Location</th>
                          <th className="px-3 py-2.5 font-semibold text-slate-600">Material &amp; Type</th>
                          <th className="px-3 py-2.5 font-semibold text-slate-600">Original Size</th>
                          <th className="px-3 py-2.5 font-semibold text-slate-600">Exact (ft)</th>
                          <th className="px-3 py-2.5 font-semibold text-slate-600">Billable Size (ft)</th>
                          <th className="px-3 py-2.5 font-semibold text-slate-600 text-right">Qty</th>
                          <th className="px-3 py-2.5 font-semibold text-slate-600 text-right">Total Sq.Ft.</th>
                          <th className="px-3 py-2.5 font-semibold text-slate-600 text-center">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {projectDetail.measurements.map((m) => (
                          <tr key={m.id} className="hover:bg-slate-50/80 transition-colors">
                            <td className="px-3 py-2.5 font-semibold font-num">{m.window_code}</td>
                            <td className="px-3 py-2.5">{m.room_location || '—'}</td>
                            <td className="px-3 py-2.5">{m.material} · {m.window_type}</td>
                            <td className="px-3 py-2.5 font-num">{m.width_raw} × {m.height_raw} ({m.unit})</td>
                            <td className="px-3 py-2.5 font-num text-slate-500">
                              {Number(m.width_exact_ft).toFixed(2)} × {Number(m.height_exact_ft).toFixed(2)}
                            </td>
                            <td className="px-3 py-2.5 font-num font-semibold text-slate-900">
                              {m.width_billable_ft} × {m.height_billable_ft} ft
                            </td>
                            <td className="px-3 py-2.5 font-num text-right">{m.quantity}</td>
                            <td className="px-3 py-2.5 font-num text-right font-semibold">{m.total_sqft}</td>
                            <td className="px-3 py-2.5 text-center">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => openEditMeasurement(m)}
                                  className="p-1 text-slate-600 hover:bg-slate-100 rounded cursor-pointer transition-colors"
                                  title="Edit measurement"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await apiRequest(`/api/measurements/${m.id}`, { method: 'DELETE' });
                                    await loadProjectDetail(p.id);
                                    onNotify('Measurement removed.');
                                  }}
                                  className="p-1 text-red-600 hover:bg-red-50 rounded cursor-pointer transition-colors"
                                  title="Delete measurement"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          </Panel>
        )}

        {detailTab === 'documents' && (
          <Panel
            title="Uploaded Bill PDFs"
            subtitle="Upload PDF bills from your HTML estimator and view or manage them anytime."
            action={
              <Button
                size="sm"
                onClick={() => {
                  setUploadPdfDate(todayISO());
                  setUploadPdfFile(null);
                  setUploadPdfNotes('');
                  setShowUploadPdfModal(true);
                }}
              >
                <Upload className="w-3.5 h-3.5" />
                Upload PDF
              </Button>
            }
          >
            {uploadedPdfs.length === 0 ? (
              <div className="py-8 text-center space-y-2.5">
                <p className="text-xs text-slate-500">
                  No bill PDFs uploaded for this project yet.
                </p>
                <Button
                  size="sm"
                  onClick={() => {
                    setUploadPdfDate(todayISO());
                    setUploadPdfFile(null);
                    setUploadPdfNotes('');
                    setShowUploadPdfModal(true);
                  }}
                >
                  <Upload className="w-3.5 h-3.5" />
                  Upload PDF
                </Button>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 text-sm">
                {uploadedPdfs.map((d) => {
                  const meta = parsePdfMeta(d);
                  const sizeKb = meta.fileSize ? `${Math.max(1, Math.round(meta.fileSize / 1024))} KB` : '';
                  return (
                    <div key={d.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <FileText className="w-4 h-4 text-red-600 mt-0.5 shrink-0" />
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 truncate">
                            {meta.fileName || `${d.doc_no}.pdf`}
                          </p>
                          <p className="text-xs text-slate-500 font-num">
                            {d.doc_no} · {formatDateDDMMYYYY(d.doc_date)}
                            {sizeKb ? ` · ${sizeKb}` : ''}
                            {meta.notes ? ` · ${meta.notes}` : ''}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <Button variant="secondary" size="sm" onClick={() => handleViewProjectPdf(d)}>
                          <Eye className="w-3.5 h-3.5" />
                          View PDF
                        </Button>
                        <button
                          type="button"
                          onClick={() => handleDeleteProjectPdf(d.id, meta.fileName || d.doc_no)}
                          className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                          title="Delete PDF"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Panel>
        )}

        {detailTab === 'payments' && (
          <Panel
            title="Project Payment History"
            subtitle={`Final Bill: ${formatINR(billed)} · Collected: ${formatINR(collected)} · Balance Due: ${formatINR(balanceDue)}`}
            action={
              <Button
                size="sm"
                onClick={() => {
                  setEditingPayId(null);
                  setShowPayModal(true);
                }}
              >
                <CreditCard className="w-3.5 h-3.5" />
                Record Payment
              </Button>
            }
          >
            {projectDetail.payments.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">No advance or partial payments recorded yet.</p>
            ) : (
              <div className="divide-y divide-slate-100 text-sm">
                {projectDetail.payments.map((pay) => (
                  <div key={pay.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="font-semibold text-slate-900 font-num">
                        {pay.receipt_no}{' '}
                        <span className="font-sans font-normal text-xs text-slate-500">
                          · {pay.payment_category} · {pay.payment_method} · {formatDateDDMMYYYY(pay.payment_date)}
                        </span>
                      </p>
                      <p className="text-xs text-slate-500">
                        {pay.reference_no ? `Ref: ${pay.reference_no} · ` : ''}{pay.notes || 'Recorded by ' + pay.created_by}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-bold font-num text-emerald-700 mr-1">{formatINR(pay.amount)}</span>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() =>
                          downloadPaymentReceiptPdf(pay, projectDetail.customer?.name || 'Customer', settings, {
                            customerPhone: projectDetail.customer?.mobile || '',
                            customerGstin: projectDetail.customer?.gstin || '',
                            customerAddress:
                              p.site_address ||
                              projectDetail.customer?.site_address ||
                              projectDetail.customer?.address ||
                              '',
                            projectRef: p.project_ref,
                            projectTitle: p.title,
                            totalBill: billed,
                            totalPaid: collected,
                            balanceDue,
                          })
                        }
                      >
                        <Download className="w-3.5 h-3.5" />
                        Receipt
                      </Button>
                      <button
                        type="button"
                        onClick={() => openEditPayment(pay)}
                        className="p-1.5 text-slate-600 hover:bg-slate-100 rounded cursor-pointer"
                        title="Edit payment"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeletePayment(pay.id, pay.receipt_no)}
                        className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                        title="Delete payment"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Panel>
        )}

        {detailTab === 'timeline' && (
          <Panel title="Chronological Project Timeline">
            {timeline.length === 0 ? (
              <p className="text-xs text-slate-500">No timeline entries yet.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {timeline.map((ev, idx) => (
                  <div key={idx} className="py-3 flex justify-between gap-4 text-xs">
                    <div>
                      <p className="font-semibold text-slate-900">{ev.event}</p>
                      {ev.note && <p className="text-slate-500 mt-0.5">{ev.note}</p>}
                    </div>
                    <div className="text-right text-slate-500 shrink-0 font-num">
                      <p>{formatDateDDMMYYYY(ev.at)}</p>
                      <p>{ev.actor}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Panel>
        )}
        </div>

        {/* Measurement Modal */}
        <Modal
          open={showMeasModal}
          onClose={() => {
            setShowMeasModal(false);
            setEditingMeasId(null);
          }}
          title={editingMeasId ? 'Edit Site Measurement' : 'Add Site Measurement'}
          subtitle="Original entered values and billable converted feet are stored separately."
        >
          <form onSubmit={handleAddMeasurement} className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <FieldLabel required>Window Code</FieldLabel>
                <Input value={measForm.window_code} onChange={(e) => setMeasForm({ ...measForm, window_code: e.target.value })} required />
              </div>
              <div>
                <FieldLabel>Room / Location</FieldLabel>
                <Input value={measForm.room_location} onChange={(e) => setMeasForm({ ...measForm, room_location: e.target.value })} placeholder="Hall / Bedroom" />
              </div>
              <div>
                <FieldLabel>Material</FieldLabel>
                <Select value={measForm.material} onChange={(e) => setMeasForm({ ...measForm, material: e.target.value })}>
                  <option value="uPVC">uPVC</option>
                  <option value="Aluminium">Aluminium</option>
                </Select>
              </div>
              <div>
                <FieldLabel>Window Type</FieldLabel>
                <Select value={measForm.window_type} onChange={(e) => setMeasForm({ ...measForm, window_type: e.target.value })}>
                  <option value="sliding3">Sliding 3 Track</option>
                  <option value="sliding25">Sliding 2.5 Track</option>
                  <option value="sliding2">Sliding 2 Track</option>
                  <option value="openable">Openable Window</option>
                  <option value="ventilator">Fixed Louvers + Fan</option>
                  <option value="partition">Partition (With Door)</option>
                  <option value="door">Sliding / Openable Door</option>
                  <option value="fixed">Fixed Glass</option>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <FieldLabel required>Unit</FieldLabel>
                <Select value={measForm.unit} onChange={(e) => setMeasForm({ ...measForm, unit: e.target.value as MeasurementUnit })}>
                  <option value="in">Inches (in)</option>
                  <option value="mm">Millimetres (mm)</option>
                  <option value="ft">Feet (ft)</option>
                  <option value="ft_in">Feet &amp; Inches (e.g. 4'6)</option>
                </Select>
              </div>
              <div>
                <FieldLabel required>Width</FieldLabel>
                <Input value={measForm.width_raw} onChange={(e) => setMeasForm({ ...measForm, width_raw: e.target.value })} placeholder={measForm.unit === 'ft_in' ? "4'6" : '58'} required />
              </div>
              <div>
                <FieldLabel required>Height</FieldLabel>
                <Input value={measForm.height_raw} onChange={(e) => setMeasForm({ ...measForm, height_raw: e.target.value })} placeholder={measForm.unit === 'ft_in' ? "4'0" : '48'} required />
              </div>
              <div>
                <FieldLabel required>Quantity</FieldLabel>
                <Input type="number" min="1" value={measForm.quantity} onChange={(e) => setMeasForm({ ...measForm, quantity: e.target.value })} required />
              </div>
            </div>

            {measForm.unit !== 'ft' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-lg bg-slate-50 border border-slate-200">
                <div>
                  <FieldLabel>Width Rounding Rule (Exact: {measPreview.wExact.toFixed(2)} ft)</FieldLabel>
                  <Select value={measForm.width_round_rule} onChange={(e) => setMeasForm({ ...measForm, width_round_rule: e.target.value as RoundingRule })}>
                    <option value="exact">Exact measurement</option>
                    <option value="ceil05">Next 0.5 feet</option>
                    <option value="ceil1">Next 1 foot</option>
                    <option value="custom">Custom rounded feet</option>
                  </Select>
                  {measForm.width_round_rule === 'custom' && (
                    <Input className="mt-2" type="number" step="0.01" placeholder="Custom width in ft" value={measForm.width_custom_ft} onChange={(e) => setMeasForm({ ...measForm, width_custom_ft: e.target.value })} />
                  )}
                </div>
                <div>
                  <FieldLabel>Height Rounding Rule (Exact: {measPreview.hExact.toFixed(2)} ft)</FieldLabel>
                  <Select value={measForm.height_round_rule} onChange={(e) => setMeasForm({ ...measForm, height_round_rule: e.target.value as RoundingRule })}>
                    <option value="exact">Exact measurement</option>
                    <option value="ceil05">Next 0.5 feet</option>
                    <option value="ceil1">Next 1 foot</option>
                    <option value="custom">Custom rounded feet</option>
                  </Select>
                  {measForm.height_round_rule === 'custom' && (
                    <Input className="mt-2" type="number" step="0.01" placeholder="Custom height in ft" value={measForm.height_custom_ft} onChange={(e) => setMeasForm({ ...measForm, height_custom_ft: e.target.value })} />
                  )}
                </div>
              </div>
            )}

            <div className="p-3 rounded-lg bg-slate-900 text-white text-xs flex flex-wrap justify-between gap-2 font-num">
              <span>Billable: {measPreview.wBill.toFixed(2)} × {measPreview.hBill.toFixed(2)} ft</span>
              <span>Per Unit: {measPreview.sqftUnit.toFixed(2)} Sq.Ft.</span>
              <span className="font-bold">Total Area: {measPreview.totalSqft.toFixed(2)} Sq.Ft.</span>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel>Measurement Date</FieldLabel>
                <Input type="date" value={measForm.measurement_date} onChange={(e) => setMeasForm({ ...measForm, measurement_date: e.target.value })} />
              </div>
              <div>
                <FieldLabel>Notes</FieldLabel>
                <Input value={measForm.notes} onChange={(e) => setMeasForm({ ...measForm, notes: e.target.value })} placeholder="Optional site remarks" />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setShowMeasModal(false);
                  setEditingMeasId(null);
                }}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting ? 'Saving...' : editingMeasId ? 'Save Changes' : 'Save Measurement'}
              </Button>
            </div>
          </form>
        </Modal>

        {/* Record / Edit Payment Modal */}
        <Modal
          open={showPayModal}
          onClose={() => {
            setShowPayModal(false);
            setEditingPayId(null);
          }}
          title={editingPayId ? 'Edit Customer Payment' : 'Record Customer Payment'}
          subtitle={`Balance Due: ${formatINR(balanceDue)}`}
          maxWidth="max-w-lg"
        >
          <form onSubmit={handleRecordPayment} className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel required>Payment Date</FieldLabel>
                <Input type="date" value={payForm.payment_date} onChange={(e) => setPayForm({ ...payForm, payment_date: e.target.value })} required />
              </div>
              <div>
                <FieldLabel required>Category</FieldLabel>
                <Select value={payForm.payment_category} onChange={(e) => setPayForm({ ...payForm, payment_category: e.target.value as 'Advance' | 'Partial' | 'Final' })}>
                  <option value="Advance">Advance</option>
                  <option value="Partial">Partial</option>
                  <option value="Final">Final</option>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel required>Amount (₹)</FieldLabel>
                <Input type="number" step="0.01" min="1" value={payForm.amount} onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })} required />
              </div>
              <div>
                <FieldLabel required>Payment Method</FieldLabel>
                <Select value={payForm.payment_method} onChange={(e) => setPayForm({ ...payForm, payment_method: e.target.value })}>
                  {(settings.paymentMethods || ['Cash', 'UPI', 'Bank Transfer', 'Cheque']).map((m) => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                </Select>
              </div>
            </div>
            <div>
              <FieldLabel>UTR / Cheque / Reference No.</FieldLabel>
              <Input value={payForm.reference_no} onChange={(e) => setPayForm({ ...payForm, reference_no: e.target.value })} placeholder="Optional transaction reference" />
            </div>
            <div>
              <FieldLabel>Notes</FieldLabel>
              <Input value={payForm.notes} onChange={(e) => setPayForm({ ...payForm, notes: e.target.value })} />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setShowPayModal(false);
                  setEditingPayId(null);
                }}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting ? 'Saving...' : editingPayId ? 'Save Payment Changes' : 'Confirm & Save Payment'}
              </Button>
            </div>
          </form>
        </Modal>

        {/* Update Total Bill Amount Modal */}
        <Modal
          open={showBillModal}
          onClose={() => setShowBillModal(false)}
          title="Update Total Bill Amount"
          subtitle={`Collected so far: ${formatINR(collected)}`}
          maxWidth="max-w-md"
        >
          <form onSubmit={handleUpdateBillAmount} className="space-y-4">
            <div>
              <FieldLabel required>Total Bill Amount (₹)</FieldLabel>
              <Input
                type="number"
                step="0.01"
                min="0"
                value={billForm.final_billed_amount}
                onChange={(e) => setBillForm({ ...billForm, final_billed_amount: e.target.value })}
                placeholder="Enter total bill amount"
                required
              />
            </div>
            <div>
              <FieldLabel>Note / Remarks (Optional)</FieldLabel>
              <Input
                value={billForm.timeline_note}
                onChange={(e) => setBillForm({ ...billForm, timeline_note: e.target.value })}
                placeholder="e.g., Final bill amount confirmed"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => setShowBillModal(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting ? 'Saving...' : 'Save Bill Amount'}
              </Button>
            </div>
          </form>
        </Modal>

        {/* Upload Bill PDF Modal */}
        <Modal
          open={showUploadPdfModal}
          onClose={() => setShowUploadPdfModal(false)}
          title="Upload Bill PDF"
          subtitle={`Attach a PDF bill or estimate to ${p.project_ref} · ${p.title} (Max 10 MB)`}
          maxWidth="max-w-md"
        >
          <form onSubmit={handleUploadProjectPdf} className="space-y-4">
            <div>
              <FieldLabel required>Select PDF File</FieldLabel>
              <input
                type="file"
                accept="application/pdf,.pdf"
                onChange={(e) => setUploadPdfFile(e.target.files?.[0] || null)}
                required
                className="block w-full text-xs text-slate-700 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-slate-900 file:text-white hover:file:bg-slate-800 border border-slate-300 rounded-lg p-1.5 cursor-pointer"
              />
              {uploadPdfFile && (
                <p className="text-[11px] text-slate-500 mt-1 font-num">
                  Selected: {uploadPdfFile.name} ({Math.max(1, Math.round(uploadPdfFile.size / 1024))} KB)
                </p>
              )}
            </div>
            <div>
              <FieldLabel>Bill Date</FieldLabel>
              <Input type="date" value={uploadPdfDate} onChange={(e) => setUploadPdfDate(e.target.value)} />
            </div>
            <div>
              <FieldLabel>Notes (Optional)</FieldLabel>
              <Input
                value={uploadPdfNotes}
                onChange={(e) => setUploadPdfNotes(e.target.value)}
                placeholder="e.g., Final Bill B-122"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => setShowUploadPdfModal(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={submitting || !uploadPdfFile}>
                <Upload className="w-3.5 h-3.5" />
                {submitting ? 'Uploading...' : 'Upload PDF'}
              </Button>
            </div>
          </form>
        </Modal>

        {/* In-App PDF Viewer Modal */}
        <Modal
          open={Boolean(viewerPdf)}
          onClose={closeViewerPdf}
          title={viewerPdf?.title || 'View Bill PDF'}
          maxWidth="max-w-4xl"
        >
          {viewerPdf && (
            <div className="space-y-3">
              <div className="flex justify-end gap-2">
                <a
                  href={viewerPdf.url}
                  download={viewerPdf.fileName}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
                >
                  <Download className="w-3.5 h-3.5" />
                  Save PDF Copy
                </a>
                <Button variant="secondary" size="sm" onClick={closeViewerPdf}>
                  Close
                </Button>
              </div>
              <PdfCanvasViewer data={viewerPdf.data} />
            </div>
          )}
        </Modal>

        <ConfirmDialog
          open={Boolean(confirmDeleteProj)}
          title="Delete Project & Linked Cash Flows"
          message={
            confirmDeleteProj
              ? `Permanently delete project ${confirmDeleteProj.ref} along with all its recorded payments, cash flow entries, measurements, and uploaded PDFs?`
              : ''
          }
          confirmLabel="Delete Project"
          danger
          loading={submitting}
          onCancel={() => setConfirmDeleteProj(null)}
          onConfirm={async () => {
            if (!confirmDeleteProj) return;
            setSubmitting(true);
            try {
              await handleDeleteProject(confirmDeleteProj.id, confirmDeleteProj.ref);
              setConfirmDeleteProj(null);
            } finally {
              setSubmitting(false);
            }
          }}
        />

        {/* Edit Project Modal (accessible inside project detail too) */}
        <Modal
          open={showProjModal && Boolean(editingProjId)}
          onClose={() => {
            setShowProjModal(false);
            setEditingProjId(null);
          }}
          title="Edit Project Details"
        >
          <form onSubmit={handleCreateProject} className="space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <FieldLabel required>Project Title</FieldLabel>
                <Input
                  value={projForm.title}
                  onChange={(e) => setProjForm({ ...projForm, title: e.target.value })}
                  required
                />
              </div>
              <div>
                <FieldLabel>Site Address</FieldLabel>
                <Input
                  value={projForm.site_address}
                  onChange={(e) => setProjForm({ ...projForm, site_address: e.target.value })}
                />
              </div>
              <div>
                <FieldLabel>Area</FieldLabel>
                <Input
                  value={projForm.area}
                  onChange={(e) => setProjForm({ ...projForm, area: e.target.value })}
                />
              </div>
              <div>
                <FieldLabel>Stage</FieldLabel>
                <Select
                  value={projForm.stage}
                  onChange={(e) => setProjForm({ ...projForm, stage: e.target.value })}
                >
                  {activeStages.map((s) => (
                    <option key={s.id} value={s.name}>{s.order}. {s.name}</option>
                  ))}
                </Select>
              </div>
              <div>
                <FieldLabel>Manual Rough Estimate (₹)</FieldLabel>
                <Input
                  type="number"
                  step="100"
                  value={projForm.rough_estimate}
                  onChange={(e) => setProjForm({ ...projForm, rough_estimate: e.target.value })}
                />
              </div>
              <div>
                <FieldLabel>Measurement Date</FieldLabel>
                <Input
                  type="date"
                  value={projForm.measurement_date}
                  onChange={(e) => setProjForm({ ...projForm, measurement_date: e.target.value })}
                />
              </div>
              <div>
                <FieldLabel>Notes</FieldLabel>
                <Input
                  value={projForm.notes}
                  onChange={(e) => setProjForm({ ...projForm, notes: e.target.value })}
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setShowProjModal(false);
                  setEditingProjId(null);
                }}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting ? 'Saving...' : 'Save Project'}
              </Button>
            </div>
          </form>
        </Modal>
      </div>
    );
  }

  // ---------- MAIN LIST VIEWS ----------
  const projectCols: ColumnDef<Record<string, string>>[] = [
    {
      accessorKey: 'project_ref',
      header: 'Ref',
      cell: ({ row }) => (
        <button
          type="button"
          onClick={() => setSelectedProjectId(row.original.id)}
          className="font-semibold font-num text-blue-700 hover:underline cursor-pointer"
        >
          {row.original.project_ref}
        </button>
      ),
    },
    {
      accessorKey: 'customer_name',
      header: 'Customer & Project',
      cell: ({ row }) => (
        <div>
          <p className="font-medium text-slate-900">{row.original.customer_name}</p>
          <p className="text-xs text-slate-500">{row.original.title} · {row.original.area || row.original.site_address || 'Bengaluru'}</p>
        </div>
      ),
    },
    {
      accessorKey: 'stage',
      header: 'Stage',
      cell: ({ row }) => (
        <StatusText
          label={row.original.stage}
          tone={
            row.original.stage === 'Completed' || row.original.stage === 'Fully Paid'
              ? 'success'
              : row.original.stage === 'Cancelled / Lost'
              ? 'danger'
              : 'info'
          }
        />
      ),
    },
    {
      accessorKey: 'final_billed_amount',
      header: 'Bill Amount / Paid',
      cell: ({ row }) => (
        <div className="font-num text-xs">
          <p className="font-semibold">{formatINR(row.original.final_billed_amount)}</p>
          <p className="text-emerald-700">Paid: {formatINR(row.original.collected_amount)}</p>
        </div>
      ),
    },
    {
      accessorKey: 'outstanding_balance',
      header: 'Balance Due',
      cell: ({ row }) => {
        const bal = Number(row.original.outstanding_balance || 0);
        return (
          <span className={`font-num text-xs font-semibold ${bal > 0 ? 'text-amber-700' : 'text-slate-500'}`}>
            {formatINR(bal)}
          </span>
        );
      },
    },
    {
      id: 'actions',
      header: 'Actions',
      cell: ({ row }) => (
        <div className="flex items-center gap-1.5">
          <Button variant="secondary" size="sm" onClick={() => setSelectedProjectId(row.original.id)}>
            Open
          </Button>
          <button
            type="button"
            onClick={() => openEditProject(row.original)}
            className="p-1.5 text-slate-600 hover:bg-slate-100 rounded cursor-pointer"
            title="Edit project"
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
        </div>
      ),
    },
  ];

  const enquiryCols: ColumnDef<Record<string, string>>[] = [
    { accessorKey: 'enquiry_no', header: 'Enquiry ID', cell: ({ row }) => <span className="font-num font-semibold">{row.original.enquiry_no}</span> },
    {
      accessorKey: 'customer_name',
      header: 'Customer',
      cell: ({ row }) => (
        <div>
          <p className="font-medium text-slate-900">{row.original.customer_name}</p>
          <p className="text-xs text-slate-500 font-num">{row.original.mobile} · {formatDateDDMMYYYY(row.original.enquiry_date)}</p>
        </div>
      ),
    },
    {
      accessorKey: 'requirement',
      header: 'Enquiry & Material',
      cell: ({ row }) => (
        <div className="max-w-xs">
          <p className="text-xs font-medium text-slate-900 truncate">{row.original.requirement}</p>
          <p className="text-xs text-slate-500">{row.original.window_material_type} · Qty: {row.original.approx_quantity || '—'}</p>
        </div>
      ),
    },
    {
      accessorKey: 'rough_estimate_amount',
      header: 'Manual Rough Est.',
      cell: ({ row }) => (
        <span className="font-num text-xs font-semibold">
          {row.original.rough_estimate_amount ? formatINR(row.original.rough_estimate_amount) : '—'}
        </span>
      ),
    },
    {
      accessorKey: 'follow_up_date',
      header: 'Follow-up',
      cell: ({ row }) => <span className="font-num text-xs">{formatDateDDMMYYYY(row.original.follow_up_date)}</span>,
    },
    {
      accessorKey: 'confirmation_status',
      header: 'Confirmation Status',
      cell: ({ row }) => (
        <Select
          value={row.original.confirmation_status}
          onChange={(e) => handleUpdateEnquiryStatus(row.original.id, e.target.value)}
          className="min-h-[32px] text-xs py-1 w-44"
        >
          {CONFIRMATION_STATUSES.map((st) => (
            <option key={st} value={st}>{st}</option>
          ))}
        </Select>
      ),
    },
    {
      id: 'actions',
      header: 'Actions',
      cell: ({ row }) => (
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => openEditEnquiry(row.original)}
            className="p-1.5 text-slate-600 hover:bg-slate-100 rounded cursor-pointer"
            title="Edit enquiry"
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => handleDeleteEnquiry(row.original.id, row.original.enquiry_no)}
            className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
            title="Remove enquiry"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      ),
    },
  ];

  const customerCols: ColumnDef<Record<string, string>>[] = [
    { accessorKey: 'name', header: 'Customer Name', cell: ({ row }) => <span className="font-medium text-slate-900">{row.original.name}</span> },
    { accessorKey: 'mobile', header: 'Mobile', cell: ({ row }) => <span className="font-num text-xs">{row.original.mobile}</span> },
    { accessorKey: 'area', header: 'Area / Site', cell: ({ row }) => <span className="text-xs text-slate-600">{row.original.area || row.original.site_address || '—'}</span> },
    { accessorKey: 'gstin', header: 'GSTIN', cell: ({ row }) => <span className="font-num text-xs">{row.original.gstin || '—'}</span> },
    { accessorKey: 'project_count', header: 'Projects', cell: ({ row }) => <span className="font-num text-xs font-semibold">{row.original.project_count || 0}</span> },
    { accessorKey: 'created_at', header: 'Added', cell: ({ row }) => <span className="font-num text-xs">{formatDateDDMMYYYY(row.original.created_at)}</span> },
    {
      id: 'actions',
      header: 'Actions',
      cell: ({ row }) => (
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => openEditCustomer(row.original)}
            className="p-1.5 text-slate-600 hover:bg-slate-100 rounded cursor-pointer"
            title="Edit customer"
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => handleDeleteCustomer(row.original.id, row.original.name)}
            className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
            title="Remove customer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      ),
    },
  ];

  if (loading && projects.length === 0 && customers.length === 0 && enquiries.length === 0) {
    return <MinimalLoader label="Loading clients & projects..." />;
  }

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="overflow-x-auto no-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0">
          <div className="inline-flex p-1 bg-slate-200/70 rounded-lg min-w-max">
            {([
              ['projects', `Projects (${projects.length})`],
              ['enquiries', `Enquiries (${enquiries.length})`],
              ['customers', `Customers (${customers.length})`],
            ] as const).map(([key, lbl]) => (
              <button
                key={key}
                type="button"
                onClick={() => setViewTab(key)}
                className={`px-3.5 py-2 sm:py-1.5 text-xs font-medium rounded-md cursor-pointer transition-all duration-150 ease-out active:scale-[0.97] whitespace-nowrap ${
                  viewTab === key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => openUnifiedEnquiryModal(true)} className="w-full sm:w-auto">
            <Plus className="w-3.5 h-3.5" />
            New Customer / Enquiry
          </Button>
          <Button variant="secondary" size="sm" onClick={() => setShowProjModal(true)} className="w-full sm:w-auto">
            <Plus className="w-3.5 h-3.5" />
            New Project
          </Button>
        </div>
      </div>

      <div key={viewTab} className="animate-tab-enter">
      {viewTab === 'projects' && (
        <Panel title="Window & Aluminium Projects" subtitle="Click any project to manage measurements, E/FE/B quotations, payments, and timeline.">
          <DataTable
            data={filteredProjects}
            columns={projectCols}
            searchPlaceholder="Search by project ref, customer, area..."
            emptyTitle={loading ? 'Loading projects...' : 'No projects yet'}
            emptyDescription="Record a customer enquiry or create a project directly to begin tracking measurements, quotations, fabrication, and installation."
            emptyAction={<Button size="sm" onClick={() => openUnifiedEnquiryModal(true)}>New Customer / Enquiry</Button>}
            toolbarExtra={
              <Select
                value={stageFilter}
                onChange={(e) => setStageFilter(e.target.value)}
                className="w-full sm:w-52 min-h-[42px] sm:min-h-[38px] text-sm sm:text-xs"
              >
                <option value="all">All Stages</option>
                <option value="awaiting">Awaiting Confirmation</option>
                <option value="measurement">Measurements Pending</option>
                <option value="quoted">Quotes Awaiting Approval</option>
                <option value="advance">Advances Pending</option>
                <option value="fabrication">Fabrication in Progress</option>
                <option value="installation">Installation Pending</option>
                <option value="bill_pending">Final Bills Pending</option>
                <option value="outstanding">Outstanding Payments</option>
                {activeStages.map((s) => (
                  <option key={s.id} value={s.name}>{s.name}</option>
                ))}
              </Select>
            }
          />
        </Panel>
      )}

      {viewTab === 'enquiries' && (
        <Panel title="Customer Enquiries" subtitle="Rough estimates are entered manually by the user and never auto-calculated from final window rates.">
          <DataTable
            data={enquiries}
            columns={enquiryCols}
            searchPlaceholder="Search enquiries..."
            emptyTitle="No enquiries recorded"
            emptyDescription="Log incoming walk-in or phone enquiries along with customer details, rough pricing, and follow-up dates."
            emptyAction={<Button size="sm" onClick={() => openUnifiedEnquiryModal(true)}>New Customer / Enquiry</Button>}
          />
        </Panel>
      )}

      {viewTab === 'customers' && (
        <Panel title="Customer Directory" subtitle="Maintain one customer profile linked to multiple enquiries, projects, and site locations.">
          <DataTable
            data={customers}
            columns={customerCols}
            searchPlaceholder="Search customers by name, mobile, area..."
            emptyTitle="No customers yet"
            emptyDescription="Add your first customer profile and optionally record their enquiry at the same time."
            emptyAction={<Button size="sm" onClick={() => openUnifiedEnquiryModal(true)}>New Customer / Enquiry</Button>}
          />
        </Panel>
      )}
      </div>

      {/* Unified New Customer & Record Enquiry Modal */}
      <Modal
        open={showEnqModal}
        onClose={() => setShowEnqModal(false)}
        title="New Customer / Record Enquiry"
        subtitle="Enter customer name and mobile directly, or link to an existing customer."
      >
        <form onSubmit={handleCreateEnquiry} className="space-y-4">
          {/* Customer Selection Mode */}
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
            <div className="inline-flex rounded-lg border border-slate-300 bg-slate-50 p-0.5">
              <button
                type="button"
                onClick={() => setCustomerMode('new')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                  customerMode === 'new' ? 'bg-slate-900 text-white' : 'text-slate-700'
                }`}
              >
                New Customer
              </button>
              <button
                type="button"
                onClick={() => {
                  setCustomerMode('existing');
                  setRecordEnquiryToggle(true);
                }}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                  customerMode === 'existing' ? 'bg-slate-900 text-white' : 'text-slate-700'
                }`}
              >
                Existing Customer ({customers.length})
              </button>
            </div>

            {customerMode === 'new' && (
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={recordEnquiryToggle}
                  onChange={(e) => setRecordEnquiryToggle(e.target.checked)}
                  className="rounded border-slate-300 w-4 h-4"
                />
                Include enquiry details
              </label>
            )}
          </div>

          {/* Customer Details Section */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {customerMode === 'new' ? (
              <>
                <div>
                  <FieldLabel required>Customer Name</FieldLabel>
                  <Input
                    value={enqForm.customer_name}
                    onChange={(e) => setEnqForm({ ...enqForm, customer_name: e.target.value })}
                    placeholder="e.g. Rajesh Gowda"
                    required
                  />
                </div>
                <div>
                  <FieldLabel required>Mobile Number</FieldLabel>
                  <Input
                    type="tel"
                    inputMode="tel"
                    value={enqForm.mobile}
                    onChange={(e) => setEnqForm({ ...enqForm, mobile: e.target.value })}
                    placeholder="10-digit phone number"
                    required
                  />
                </div>
                <div>
                  <FieldLabel>Area / Locality</FieldLabel>
                  <Input
                    value={enqForm.area}
                    onChange={(e) => setEnqForm({ ...enqForm, area: e.target.value })}
                    placeholder="e.g. Vidyaranyapura, Yelahanka"
                  />
                </div>
                <div>
                  <FieldLabel>Site Address</FieldLabel>
                  <Input
                    value={enqForm.site_address}
                    onChange={(e) => setEnqForm({ ...enqForm, site_address: e.target.value })}
                    placeholder="Optional site address"
                  />
                </div>
                {!recordEnquiryToggle && (
                  <>
                    <div>
                      <FieldLabel>Alternate Number</FieldLabel>
                      <Input
                        type="tel"
                        inputMode="tel"
                        value={enqForm.alternate_mobile}
                        onChange={(e) => setEnqForm({ ...enqForm, alternate_mobile: e.target.value })}
                      />
                    </div>
                    <div>
                      <FieldLabel>GSTIN (Optional)</FieldLabel>
                      <Input
                        value={enqForm.gstin}
                        onChange={(e) => setEnqForm({ ...enqForm, gstin: e.target.value.toUpperCase() })}
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <FieldLabel>Billing Address</FieldLabel>
                      <Input
                        value={enqForm.address}
                        onChange={(e) => setEnqForm({ ...enqForm, address: e.target.value })}
                      />
                    </div>
                  </>
                )}
              </>
            ) : (
              <div className="sm:col-span-2">
                <FieldLabel required>Select Existing Customer</FieldLabel>
                <Select
                  value={enqForm.customer_id}
                  onChange={(e) => {
                    const id = e.target.value;
                    const found = customers.find((c) => c.id === id);
                    setEnqForm({
                      ...enqForm,
                      customer_id: id,
                      mobile: found?.mobile || enqForm.mobile,
                      area: found?.area || enqForm.area,
                      site_address: found?.site_address || enqForm.site_address,
                    });
                  }}
                  required
                >
                  <option value="">-- Choose Customer --</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.mobile})
                    </option>
                  ))}
                </Select>
              </div>
            )}
          </div>

          {/* Enquiry Details Section */}
          {recordEnquiryToggle && (
            <div className="space-y-3.5 pt-3 border-t border-slate-200">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <FieldLabel required>What is the customer enquiring about?</FieldLabel>
                  <Input
                    value={enqForm.requirement}
                    onChange={(e) => setEnqForm({ ...enqForm, requirement: e.target.value })}
                    placeholder="e.g. 3-Track uPVC Sliding Windows for 2BHK Villa"
                    required
                  />
                </div>
                <div>
                  <FieldLabel required>Enquiry Date</FieldLabel>
                  <Input
                    type="date"
                    value={enqForm.enquiry_date}
                    onChange={(e) => setEnqForm({ ...enqForm, enquiry_date: e.target.value })}
                    required
                  />
                </div>
                <div>
                  <FieldLabel>Window / Material Type</FieldLabel>
                  <Input
                    value={enqForm.window_material_type}
                    onChange={(e) => setEnqForm({ ...enqForm, window_material_type: e.target.value })}
                    placeholder="uPVC / Aluminium / Glass Partition"
                  />
                </div>
                <div>
                  <FieldLabel>Approximate Quantity</FieldLabel>
                  <Input
                    value={enqForm.approx_quantity}
                    onChange={(e) => setEnqForm({ ...enqForm, approx_quantity: e.target.value })}
                    placeholder="e.g. 12 windows / ~240 sq.ft."
                  />
                </div>
                <div>
                  <FieldLabel>Manual Rough Estimated Amount (₹)</FieldLabel>
                  <Input
                    type="number"
                    inputMode="decimal"
                    step="100"
                    min="0"
                    value={enqForm.rough_estimate_amount}
                    onChange={(e) => setEnqForm({ ...enqForm, rough_estimate_amount: e.target.value })}
                    placeholder="Entered manually (optional)"
                  />
                </div>
                <div>
                  <FieldLabel>Follow-up Date</FieldLabel>
                  <Input
                    type="date"
                    value={enqForm.follow_up_date}
                    onChange={(e) => setEnqForm({ ...enqForm, follow_up_date: e.target.value })}
                  />
                </div>
                {customerMode === 'existing' && (
                  <div>
                    <FieldLabel>Area / Site</FieldLabel>
                    <Input
                      value={enqForm.area}
                      onChange={(e) => setEnqForm({ ...enqForm, area: e.target.value })}
                    />
                  </div>
                )}
              </div>
              <div>
                <FieldLabel>Description &amp; Notes</FieldLabel>
                <Textarea
                  rows={2}
                  value={enqForm.description}
                  onChange={(e) => setEnqForm({ ...enqForm, description: e.target.value })}
                />
              </div>
              <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer py-1">
                <input
                  type="checkbox"
                  checked={enqForm.create_project}
                  onChange={(e) => setEnqForm({ ...enqForm, create_project: e.target.checked })}
                  className="rounded border-slate-300 w-4 h-4"
                />
                Automatically create a linked Project record for this enquiry
              </label>
            </div>
          )}

          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setShowEnqModal(false)} className="w-full sm:w-auto">
              Cancel
            </Button>
            <Button type="submit" disabled={submitting} className="w-full sm:w-auto">
              {submitting
                ? 'Saving...'
                : !recordEnquiryToggle
                ? 'Save Customer'
                : customerMode === 'new'
                ? 'Save Customer & Enquiry'
                : 'Save Enquiry'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Create / Edit Project Modal */}
      <Modal
        open={showProjModal}
        onClose={() => {
          setShowProjModal(false);
          setEditingProjId(null);
        }}
        title={editingProjId ? 'Edit Project' : 'Create Window / Aluminium Project'}
      >
        <form onSubmit={handleCreateProject} className="space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {!editingProjId && (
              <div>
                <FieldLabel required>Customer</FieldLabel>
                <Select value={projForm.customer_id} onChange={(e) => setProjForm({ ...projForm, customer_id: e.target.value })} required>
                  <option value="">-- Choose Customer --</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>{c.name} ({c.mobile})</option>
                  ))}
                </Select>
              </div>
            )}
            <div className={editingProjId ? 'sm:col-span-2' : ''}>
              <FieldLabel required>Project Title</FieldLabel>
              <Input value={projForm.title} onChange={(e) => setProjForm({ ...projForm, title: e.target.value })} placeholder="e.g. First Floor uPVC Windows" required />
            </div>
            <div>
              <FieldLabel>Site Address</FieldLabel>
              <Input value={projForm.site_address} onChange={(e) => setProjForm({ ...projForm, site_address: e.target.value })} />
            </div>
            <div>
              <FieldLabel>Area</FieldLabel>
              <Input value={projForm.area} onChange={(e) => setProjForm({ ...projForm, area: e.target.value })} />
            </div>
            <div>
              <FieldLabel>Stage</FieldLabel>
              <Select value={projForm.stage} onChange={(e) => setProjForm({ ...projForm, stage: e.target.value })}>
                {activeStages.map((s) => (
                  <option key={s.id} value={s.name}>{s.order}. {s.name}</option>
                ))}
              </Select>
            </div>
            <div>
              <FieldLabel>Manual Rough Estimate (₹)</FieldLabel>
              <Input type="number" step="100" value={projForm.rough_estimate} onChange={(e) => setProjForm({ ...projForm, rough_estimate: e.target.value })} />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setShowProjModal(false);
                setEditingProjId(null);
              }}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? 'Saving...' : editingProjId ? 'Save Changes' : 'Create Project'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Edit Customer Modal */}
      <Modal
        open={Boolean(editingCustId)}
        onClose={() => setEditingCustId(null)}
        title="Edit Customer Details"
      >
        <form onSubmit={handleSaveCustomerEdit} className="space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <FieldLabel required>Customer Name</FieldLabel>
              <Input value={custEditForm.name} onChange={(e) => setCustEditForm({ ...custEditForm, name: e.target.value })} required />
            </div>
            <div>
              <FieldLabel required>Mobile Number</FieldLabel>
              <Input value={custEditForm.mobile} onChange={(e) => setCustEditForm({ ...custEditForm, mobile: e.target.value })} required />
            </div>
            <div>
              <FieldLabel>Alternate Number</FieldLabel>
              <Input value={custEditForm.alternate_mobile} onChange={(e) => setCustEditForm({ ...custEditForm, alternate_mobile: e.target.value })} />
            </div>
            <div>
              <FieldLabel>GSTIN</FieldLabel>
              <Input value={custEditForm.gstin} onChange={(e) => setCustEditForm({ ...custEditForm, gstin: e.target.value.toUpperCase() })} />
            </div>
            <div>
              <FieldLabel>Area / Locality</FieldLabel>
              <Input value={custEditForm.area} onChange={(e) => setCustEditForm({ ...custEditForm, area: e.target.value })} />
            </div>
            <div>
              <FieldLabel>Site Address</FieldLabel>
              <Input value={custEditForm.site_address} onChange={(e) => setCustEditForm({ ...custEditForm, site_address: e.target.value })} />
            </div>
            <div className="sm:col-span-2">
              <FieldLabel>Billing Address</FieldLabel>
              <Input value={custEditForm.address} onChange={(e) => setCustEditForm({ ...custEditForm, address: e.target.value })} />
            </div>
            <div className="sm:col-span-2">
              <FieldLabel>Notes</FieldLabel>
              <Input value={custEditForm.notes} onChange={(e) => setCustEditForm({ ...custEditForm, notes: e.target.value })} />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setEditingCustId(null)}>Cancel</Button>
            <Button type="submit" disabled={submitting}>{submitting ? 'Saving...' : 'Save Customer'}</Button>
          </div>
        </form>
      </Modal>

      {/* Edit Enquiry Modal */}
      <Modal
        open={Boolean(editingEnqId)}
        onClose={() => setEditingEnqId(null)}
        title="Edit Enquiry Details"
      >
        <form onSubmit={handleSaveEnquiryEdit} className="space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <FieldLabel required>Requirement</FieldLabel>
              <Input value={enqEditForm.requirement} onChange={(e) => setEnqEditForm({ ...enqEditForm, requirement: e.target.value })} required />
            </div>
            <div>
              <FieldLabel>Enquiry Date</FieldLabel>
              <Input type="date" value={enqEditForm.enquiry_date} onChange={(e) => setEnqEditForm({ ...enqEditForm, enquiry_date: e.target.value })} />
            </div>
            <div>
              <FieldLabel>Material Type</FieldLabel>
              <Input value={enqEditForm.window_material_type} onChange={(e) => setEnqEditForm({ ...enqEditForm, window_material_type: e.target.value })} />
            </div>
            <div>
              <FieldLabel>Approx Quantity</FieldLabel>
              <Input value={enqEditForm.approx_quantity} onChange={(e) => setEnqEditForm({ ...enqEditForm, approx_quantity: e.target.value })} />
            </div>
            <div>
              <FieldLabel>Rough Estimate (₹)</FieldLabel>
              <Input type="number" step="100" value={enqEditForm.rough_estimate_amount} onChange={(e) => setEnqEditForm({ ...enqEditForm, rough_estimate_amount: e.target.value })} />
            </div>
            <div>
              <FieldLabel>Follow-up Date</FieldLabel>
              <Input type="date" value={enqEditForm.follow_up_date} onChange={(e) => setEnqEditForm({ ...enqEditForm, follow_up_date: e.target.value })} />
            </div>
            <div>
              <FieldLabel>Status</FieldLabel>
              <Select value={enqEditForm.confirmation_status} onChange={(e) => setEnqEditForm({ ...enqEditForm, confirmation_status: e.target.value })}>
                {CONFIRMATION_STATUSES.map((st) => (
                  <option key={st} value={st}>{st}</option>
                ))}
              </Select>
            </div>
            <div className="sm:col-span-2">
              <FieldLabel>Description / Notes</FieldLabel>
              <Textarea rows={2} value={enqEditForm.description} onChange={(e) => setEnqEditForm({ ...enqEditForm, description: e.target.value })} />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setEditingEnqId(null)}>Cancel</Button>
            <Button type="submit" disabled={submitting}>{submitting ? 'Saving...' : 'Save Enquiry'}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
