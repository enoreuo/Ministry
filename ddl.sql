CREATE TABLE dbo.[Employees] (
    [معرف_الموظف]   INT NOT NULL PRIMARY KEY,
    [الرقم]         INT NOT NULL,
    [الاسم]         NVARCHAR(100) NOT NULL,
    [تاريخ_الميلاد] DATE NULL,
    [الولاية]       NVARCHAR(50) NULL
);

CREATE TABLE dbo.[Job_data] (
    [معرف_البيانات_الوظيفية] INT NOT NULL PRIMARY KEY,
    [معرف_الموظف]            INT NOT NULL UNIQUE,
    [الدرجة]                 NVARCHAR(30) NULL,
    [تاريخ_التعيين]          DATE NULL,
    [تاريخ_آخر_ترقية]        DATE NULL
);

CREATE TABLE dbo.[Qualifications] (
    [معرف_المؤهل]   INT NOT NULL PRIMARY KEY,
    [معرف_الموظف]   INT NOT NULL,
    [المؤهل_العلمي] NVARCHAR(30) NOT NULL,
    [التخصص]        NVARCHAR(100) NULL
);

CREATE TABLE dbo.[Record] (
    [معرف_السجل]       INT NOT NULL PRIMARY KEY,
    [معرف_الموظف]      INT NOT NULL UNIQUE,
    [رقم_الاستمارة]    NVARCHAR(20) NULL,
    [رقم_الفهرست]      NVARCHAR(50) NULL,
    [ملاحظات_البيانات] NVARCHAR(500) NULL,
    [المصدر]           NVARCHAR(300) NULL
);



BULK INSERT dbo.[Employees]
FROM 'C:\Database\Employees.csv'
WITH (FORMAT='CSV', FIRSTROW=2, FIELDTERMINATOR=',',
      CODEPAGE='65001', FIELDQUOTE='"', TABLOCK);
GO
BULK INSERT dbo.[Job_data]
FROM 'C:\Database\JobData.csv'
WITH (FORMAT='CSV', FIRSTROW=2, FIELDTERMINATOR=',',
      CODEPAGE='65001', FIELDQUOTE='"', TABLOCK);
GO
BULK INSERT dbo.[Qualifications]
FROM 'C:\Database\Qualifications.csv'
WITH (FORMAT='CSV', FIRSTROW=2, FIELDTERMINATOR=',',
      CODEPAGE='65001', FIELDQUOTE='"', TABLOCK);
GO
BULK INSERT dbo.[Record]
FROM 'C:\Database\Records.csv'
WITH (FORMAT='CSV', FIRSTROW=2, FIELDTERMINATOR=',',
      CODEPAGE='65001', FIELDQUOTE='"', TABLOCK);
GO



USE [min_gover];
GO

SET XACT_ABORT ON;

BEGIN TRY
    BEGIN TRANSACTION;

    -- Delete old records from child tables first
    DELETE FROM dbo.Employees;
    DELETE FROM dbo.Job_data;
    DELETE FROM dbo.Qualifications;
    DELETE FROM dbo.Record;
    -- Delete employees last
    DELETE FROM dbo.Employees;

    COMMIT TRANSACTION;

    PRINT N'Old data deleted successfully.';

END TRY
BEGIN CATCH

    IF @@TRANCOUNT > 0
        ROLLBACK TRANSACTION;

    THROW;

END CATCH;
GO

