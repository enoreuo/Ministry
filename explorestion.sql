
--معرفة حملة الماجستير من الموظفين
SET STATISTICS TIME ON;
SELECT
    e.[معرف_الموظف],
    e.[الاسم],
    q.[المؤهل_العلمي],
    q.[التخصص]
FROM dbo.Employees e
JOIN dbo.Qualifications q ON q.[معرف_الموظف] = e.[معرف_الموظف]
WHERE q.[المؤهل_العلمي] = N'ماجستير'
ORDER BY e.[الاسم];
SET STATISTICS TIME OFF;

--كم موظف في كل درجة
SET STATISTICS TIME ON;
SELECT ISNULL([الدرجة], N'غير محدد') AS [الدرجة], COUNT(*) AS [العدد]
FROM dbo.Job_data
GROUP BY [الدرجة]
ORDER BY [العدد] DESC;
SET STATISTICS TIME OFF;

--كم تعيين في كل سنة
SET STATISTICS TIME ON;
SELECT YEAR([تاريخ_التعيين]) AS [السنة], COUNT(*) AS [العدد]
FROM dbo.Job_data
WHERE [تاريخ_التعيين] IS NOT NULL
GROUP BY YEAR([تاريخ_التعيين])
ORDER BY [السنة];
SET STATISTICS TIME OFF;

--توزيع المؤهلات حسب كل درجة
SET STATISTICS TIME ON;
SELECT j.[الدرجة],
       COUNT(*) AS [الإجمالي],
       SUM(CASE WHEN q.[المؤهل_العلمي] = N'بكالوريوس' THEN 1 ELSE 0 END) AS [بكالوريوس],
       SUM(CASE WHEN q.[المؤهل_العلمي] = N'دبلوم عالي' THEN 1 ELSE 0 END) AS [دبلوم_عالي],
       SUM(CASE WHEN q.[المؤهل_العلمي] = N'ماجستير'   THEN 1 ELSE 0 END) AS [ماجستير],
       SUM(CASE WHEN q.[المؤهل_العلمي] = N'دكتوراه'   THEN 1 ELSE 0 END) AS [دكتوراه]
FROM dbo.Job_data j
LEFT JOIN dbo.Qualifications q ON q.[معرف_الموظف] = j.[معرف_الموظف]
GROUP BY j.[الدرجة]
ORDER BY j.[الدرجة];
SET STATISTICS TIME OFF;

--التقاعد اعتماد 60 سنة خدمة كسن تقاعد
SET STATISTICS TIME ON;
SELECT e.[الاسم], e.[تاريخ_الميلاد],
       CAST(DATEDIFF(DAY, e.[تاريخ_الميلاد], GETDATE()) / 365.25 AS INT) AS [العمر]
FROM dbo.Employees e
WHERE e.[تاريخ_الميلاد] <= DATEADD(YEAR, -60, GETDATE())
ORDER BY e.[تاريخ_الميلاد];
SET STATISTICS TIME OFF;

--عدد سنوات الخدمة لدى كل موظف
SET STATISTICS TIME ON;
SELECT e.[الاسم], j.[تاريخ_التعيين],
       CAST(DATEDIFF(DAY, j.[تاريخ_التعيين], GETDATE()) / 365.25 AS INT) AS [سنوات_الخدمة]
FROM dbo.Employees e
JOIN dbo.Job_data j ON j.[معرف_الموظف] = e.[معرف_الموظف]
WHERE j.[تاريخ_التعيين] IS NOT NULL
ORDER BY [سنوات_الخدمة] DESC;
SET STATISTICS TIME OFF;