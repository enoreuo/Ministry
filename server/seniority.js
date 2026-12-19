// قد تتغير معايير الأسبقية؛ أي تعديل عليها يكون في هذا الملف فقط.
const RANK_CTE = `RankedEmployees AS (
  SELECT e.[معرف_الموظف] AS id,
    CASE WHEN j.[الدرجة] IS NULL THEN NULL ELSE ROW_NUMBER() OVER (
      PARTITION BY j.[الدرجة]
      ORDER BY CASE WHEN j.[تاريخ_آخر_ترقية] IS NULL THEN 1 ELSE 0 END,
        j.[تاريخ_آخر_ترقية] ASC,
        CASE WHEN j.[تاريخ_التعيين] IS NULL THEN 1 ELSE 0 END,
        j.[تاريخ_التعيين] ASC,
        CASE WHEN e.[تاريخ_الميلاد] IS NULL THEN 1 ELSE 0 END,
        e.[تاريخ_الميلاد] ASC,
        e.[معرف_الموظف] ASC
    ) END AS rankNo
  FROM dbo.Employees e
  LEFT JOIN dbo.Job_data j ON j.[معرف_الموظف] = e.[معرف_الموظف]
  LEFT JOIN dbo.Employee_Status es ON es.EmployeeId = e.[معرف_الموظف]
  WHERE ISNULL(es.IsArchived, 0) = 0
)`;

const SORTS = Object.freeze({
  seniority: (gradeCases) => `CASE j.[الدرجة] ${gradeCases} ELSE 999 END ASC,
    re.rankNo ASC, e.[معرف_الموظف] ASC`,
  name: () => `e.[الاسم] ASC, e.[معرف_الموظف] ASC`,
  formNo: () => `TRY_CAST(r.[رقم_الاستمارة] AS BIGINT) ASC,
    r.[رقم_الاستمارة] ASC, e.[معرف_الموظف] ASC`,
  hireDate: () => `CASE WHEN j.[تاريخ_التعيين] IS NULL THEN 1 ELSE 0 END,
    j.[تاريخ_التعيين] ASC, e.[معرف_الموظف] ASC`
});

module.exports = { RANK_CTE, SORTS };
