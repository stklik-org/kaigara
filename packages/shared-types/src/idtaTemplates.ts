/**
 * The IDTA submodel templates the engine can **instantiate** — the catalogue's "IDTA template"
 * payload offers exactly these, and the k6 engine builds a real instance of the chosen one per
 * request, following the template's own structure, cardinalities and example values
 * (`backend/src/engines/k6/idtaInstantiation.ts`).
 *
 * Every published family is listed; the ones not (yet) wanted are commented out. To enable one:
 * uncomment it here, run `npm run idta:extract -w backend` (which reads the vendored templates under
 * `frontend/submodel-templates/`, see its README) and commit the regenerated
 * `backend/src/engines/k6/idta/templates.json`. A backend test fails while the two disagree.
 */
export const INSTANTIABLE_IDTA_TEMPLATES = [
  // "Artificial Intelligence Dataset",
  // "Artificial Intelligence Deployment",
  // "Artificial Intelligence Model Nameplate",
  // "Asset Interfaces Description",
  "Asset Interfaces Mapping Configuration",
  // "Capability Description",
  // "Carbon Footprint",
  "Contact Information",
  // "Control Component Instance",
  // "Control Component Type",
  // "Control Configuration and Parametrization for NC and CNC Machines",
  // "Creation and Classification of Materials",
  // "Data Model for Asset Location",
  // "Data Retention Policies",
  // "DEXPI",
  // "Digital Battery Passport",
  "Digital nameplate",
  "Digital Product Passport",
  // "Digital Quality Documents",
  // "Energy Flexibility Data Model",
  // "Factory Automation Data for Plant Planning",
  // "Fire Protection on Railway Vehicles",
  // "Functional Safety",
  "Handover Documentation",
  // "Hierarchical Structures enabling Bills of Material",
  // "Inspection Documents of Steel Products",
  // "Intelligent Information  for Use",
  "Maintenance Instructions",
  // "Material Data for Plastic Waste",
  // "MTP",
  "OPC UA Server Datasheet",
  // "Plant Asset Management Specification Sheet",
  // "Plastic and Rubber Moulds",
  // "Predictive Maintenance",
  // "Process Parameters Instance",
  // "Process Parameters Type",
  // "Process Variables for Manufacturing Key Performance Indicators",
  // "Product Change Notifications",
  // "Production Calendar",
  // "Provision of 3D Models",
  // "Provision of Company Data",
  // "Provision of Simulation Models",
  // "Purchase Order",
  // "Quality Control for Machining",
  // "Reliability",
  // "sensor4.0",
  // "Service Request Notification",
  // "Sizing of Power Drive Trains",
  // "Software Nameplate",
  // "Technical Data for Automated Guided Vehicles",
  "Technical_Data",
  "Time Series Data",
  // "Wireless Communication",
  // "Worskstation Worker Matching Data",
] as const;
export type InstantiableIdtaTemplate = (typeof INSTANTIABLE_IDTA_TEMPLATES)[number];

export function isInstantiableIdtaTemplate(family: string): family is InstantiableIdtaTemplate {
  return (INSTANTIABLE_IDTA_TEMPLATES as readonly string[]).includes(family);
}
