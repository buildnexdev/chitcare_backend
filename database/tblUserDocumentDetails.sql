CREATE TABLE IF NOT EXISTS tblUserDocumentDetails (
  userDocumentDetailsID INT AUTO_INCREMENT PRIMARY KEY,
  userID INT NOT NULL,
  documentName VARCHAR(150) NOT NULL,
  documentType VARCHAR(100) NULL,
  documentNumber VARCHAR(100) NULL,
  filePath VARCHAR(500) NULL,
  uploadDate DATE NULL,
  expiryDate DATE NULL,
  verificationStatus VARCHAR(30) NOT NULL DEFAULT 'Pending',
  verifiedBy INT NULL,
  remarks TEXT NULL,
  createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_document_user (userID),
  INDEX idx_document_type (documentType),
  CONSTRAINT fk_document_user FOREIGN KEY (userID) REFERENCES tblUser(userID) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
